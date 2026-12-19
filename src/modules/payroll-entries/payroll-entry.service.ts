import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";
import {
    dateFromDb,
    dateToDb,
    localDate,
    maxDate,
    minDate,
    workingDays,
} from "#utils/leave-accrual.util.js";
import {
    payrollMonthInstants,
    payrollMonthOfDate,
    payrollMonthOfInstant,
} from "#utils/payroll-month.util.js";

import {
    AMOUNT_DECIMALS,
    HOURLY_RATE_DECIMALS,
    MINUTES_PER_HOUR,
    PAID_LEAVE_DAY_MINUTES,
    PAYROLL_DEFAULT_CURRENCY,
    PAYROLL_ENTRY_MESSAGES,
} from "./payroll-entry.constants.js";
import { payrollEntryRepository } from "./payroll-entry.repository.js";

import type { Currency, PaymentStatus, PayrollStatus } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { ApprovedTimeRow, PayrollEntryRepository } from "./payroll-entry.repository.js";
import type {
    AdjustmentToLink,
    LinkedAdjustment,
    PaidLeave,
    PayrollPeriod,
    SalaryVersion,
} from "./payroll-entry.types.js";

type Client = Prisma.TransactionClient;
type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type DecimalLike = { toString(): string };

const ZERO = new Prisma.Decimal(0);
const HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

// Amounts of CLOSED and PAID payrolls are final; changes need the payroll reopened first.
function assertOpen(status: PayrollStatus) {
    if (status !== "OPEN") {
        throw new ApiError(HttpStatus.CONFLICT, PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN);
    }
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_ENTRY_MESSAGES.NOT_FOUND);
}

/* MONEY RULES */

// hourlyRate = salary / working hours of the month, kept with 6 decimals; 0 without either.
export function calculateHourlyRate(salary: Prisma.Decimal | null, workingHours: number) {
    if (!salary || workingHours <= 0) return ZERO;

    return salary.div(workingHours).toDecimalPlaces(HOURLY_RATE_DECIMALS, HALF_UP);
}

// One counted row: minutes / 60 × multiplier × rate, rounded half up to kopecks once.
export function calculateRowAmount(
    minutes: number,
    multiplier: Prisma.Decimal,
    hourlyRate: Prisma.Decimal,
) {
    return new Prisma.Decimal(minutes)
        .mul(multiplier)
        .mul(hourlyRate)
        .div(MINUTES_PER_HOUR)
        .toDecimalPlaces(AMOUNT_DECIMALS, HALF_UP);
}

// total = Σ rows + Σ bonuses − Σ deductions; every part already has two decimals, so the sum
// is exact.
export function calculateTotal(rowAmounts: Prisma.Decimal[], adjustments: LinkedAdjustment[]) {
    const rows = rowAmounts.reduce((sum, amount) => sum.add(amount), ZERO);

    return adjustments.reduce(
        (sum, { type, amount }) => (type === "BONUS" ? sum.add(amount) : sum.sub(amount)),
        rows,
    );
}

// The version in force on a day: the latest one starting on or before it.
export function salaryOn(versions: SalaryVersion[], date: Date) {
    let current: SalaryVersion | null = null;
    for (const version of versions) {
        if (version.effectiveFrom <= date) current = version;
    }

    return current;
}

// The currency of a month: currency changes only from the 1st, so the latest version starting
// before the month ends decides it.
export function monthCurrency(versions: SalaryVersion[], periodEnd: Date): Currency {
    let currency: Currency = PAYROLL_DEFAULT_CURRENCY;
    for (const version of versions) {
        if (version.effectiveFrom < periodEnd) currency = version.currency;
    }

    return currency;
}

export function minutesToHours(minutes: number) {
    return new Prisma.Decimal(minutes).div(MINUTES_PER_HOUR).toDecimalPlaces(2).toNumber();
}

function toNumber(value: DecimalLike) {
    return Number(value.toString());
}

/* READ MODEL */

type CountedTime = {
    timeEntryId: string;
    timeTypeId: string;
    workDate: Date;
    typeName: string;
    minutes: number;
    multiplier: DecimalLike;
    hourlyRate: DecimalLike;
    amount: DecimalLike;
    timeEntry: { projectId: string; workDayId: string };
};

// Per-type totals for display, built from the counted rows so they can never disagree.
export function groupTimesByType(times: CountedTime[]) {
    const groups = new Map<
        string,
        {
            timeTypeId: string;
            typeName: string;
            multiplier: number;
            minutes: number;
            amount: Prisma.Decimal;
            timeEntries: {
                id: string;
                workDayId: string;
                projectId: string;
                workDate: string;
                minutes: number;
                hours: number;
                hourlyRate: number;
                amount: number;
            }[];
        }
    >();

    for (const time of times) {
        const group = groups.get(time.timeTypeId) ?? {
            timeTypeId: time.timeTypeId,
            typeName: time.typeName,
            multiplier: toNumber(time.multiplier),
            minutes: 0,
            amount: ZERO,
            timeEntries: [],
        };
        group.minutes += time.minutes;
        group.amount = group.amount.add(time.amount.toString());
        group.timeEntries.push({
            id: time.timeEntryId,
            ...time.timeEntry,
            workDate: dateFromDb(time.workDate).toString(),
            minutes: time.minutes,
            hours: minutesToHours(time.minutes),
            hourlyRate: toNumber(time.hourlyRate),
            amount: toNumber(time.amount),
        });
        groups.set(time.timeTypeId, group);
    }

    return [...groups.values()]
        .map((group) => ({
            ...group,
            hours: minutesToHours(group.minutes),
            amount: toNumber(group.amount),
        }))
        .sort((a, b) => a.typeName.localeCompare(b.typeName));
}

type CountedLeave = {
    leaveRequestId: string;
    leaveDate: Date;
    timeTypeId: string;
    typeName: string;
    minutes: number;
    payMultiplier: DecimalLike;
    hourlyRate: DecimalLike;
    amount: DecimalLike;
};

// Paid leave per type for display, built from the counted days like the time lines.
export function groupLeavesByType(leaves: CountedLeave[]) {
    const groups = new Map<
        string,
        {
            timeTypeId: string;
            typeName: string;
            payMultiplier: number;
            minutes: number;
            amount: Prisma.Decimal;
            leaveDays: {
                leaveRequestId: string;
                leaveDate: string;
                hourlyRate: number;
                amount: number;
            }[];
        }
    >();

    for (const leave of leaves) {
        const group = groups.get(leave.timeTypeId) ?? {
            timeTypeId: leave.timeTypeId,
            typeName: leave.typeName,
            payMultiplier: toNumber(leave.payMultiplier),
            minutes: 0,
            amount: ZERO,
            leaveDays: [],
        };
        group.minutes += leave.minutes;
        group.amount = group.amount.add(leave.amount.toString());
        group.leaveDays.push({
            leaveRequestId: leave.leaveRequestId,
            leaveDate: dateFromDb(leave.leaveDate).toString(),
            hourlyRate: toNumber(leave.hourlyRate),
            amount: toNumber(leave.amount),
        });
        groups.set(leave.timeTypeId, group);
    }

    return [...groups.values()]
        .map(({ minutes, ...group }) => ({
            ...group,
            days: group.leaveDays.length,
            hours: minutesToHours(minutes),
            amount: toNumber(group.amount),
        }))
        .sort((a, b) => a.typeName.localeCompare(b.typeName));
}

function serializeEntry<T extends { totalAmount: DecimalLike }>(entry: T) {
    return { ...entry, totalAmount: toNumber(entry.totalAmount) };
}

type EntryRef = { id: string; currency: Currency };

// Payments that still count against the entry total (DRAFT, PENDING, APPROVED) are reserved.
const RESERVING_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
    "DRAFT",
    "PENDING",
    "APPROVED",
]);

// What is paid, what is on its way and what is left of one entry; a negative total owes 0.
export function summarizePayments(
    totalAmount: DecimalLike,
    payments: { amount: DecimalLike; status: PaymentStatus }[],
) {
    let paid = ZERO;
    let reserved = ZERO;
    for (const { amount, status } of payments) {
        if (status === "PAID") paid = paid.add(amount.toString());
        else if (RESERVING_PAYMENT_STATUSES.has(status)) reserved = reserved.add(amount.toString());
    }
    const owed = Prisma.Decimal.max(new Prisma.Decimal(totalAmount.toString()), ZERO);

    return {
        paidAmount: paid.toNumber(),
        reservedAmount: reserved.toNumber(),
        remainingAmount: Prisma.Decimal.max(owed.sub(paid).sub(reserved), ZERO).toNumber(),
    };
}

export class PayrollEntryService {
    constructor(
        private readonly repository: PayrollEntryRepository = payrollEntryRepository,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
        private readonly userAccounts: UserAccountService = userAccountService,
    ) {}

    /* READ API */

    // The signed-in employee's own months, oldest first, for the salary pages. Every employee may
    // view their own salary, so no scope check is needed; an account without an employee sees none.
    async getOwnHistory(actor: Actor) {
        const employee = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!employee || employee.companyId !== actor.companyId) return [];

        const entries = await this.repository.listOwnHistory(actor.companyId, employee.id);

        return entries.map((entry) => ({
            periodStart: dateFromDb(entry.payroll.periodStart).toString(),
            workingHours: entry.payroll.workingHours,
            payrollStatus: entry.payroll.status,
            currency: entry.currency,
            totalAmount: toNumber(entry.totalAmount),
            // Counted time and paid leave days are priced alike: minutes × multiplier × rate.
            rows: [
                ...entry.times.map((row) => ({
                    minutes: row.minutes,
                    multiplier: toNumber(row.multiplier),
                    hourlyRate: toNumber(row.hourlyRate),
                    amount: toNumber(row.amount),
                })),
                ...entry.leaves.map((row) => ({
                    minutes: row.minutes,
                    multiplier: toNumber(row.payMultiplier),
                    hourlyRate: toNumber(row.hourlyRate),
                    amount: toNumber(row.amount),
                })),
            ],
            adjustments: entry.adjustments.map(({ adjustment }) => ({
                type: adjustment.type,
                amount: toNumber(adjustment.amount),
                date: localDate(adjustment.effectiveAt).toString(),
            })),
            payments: entry.payments.flatMap(({ amount, paidAt }) =>
                paidAt ? [{ amount: toNumber(amount), date: localDate(paidAt).toString() }] : [],
            ),
        }));
    }

    // Entries reveal pay, so reading follows the salary view rule of employeePersonalDataService.
    async listByPayroll(actor: Actor, payrollId: string) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        const rows = await this.repository.listByPayroll(
            actor.companyId,
            payrollId,
            salaryScopeWhere(scope),
        );

        return rows.map(({ employee, payments, ...entry }) => ({
            ...serializeEntry(entry),
            employeeName: employee.fullName,
            employeePosition: employee.position,
            ...summarizePayments(entry.totalAmount, payments),
        }));
    }

    // Per payroll month: how many visible entries it has and, per currency, the total owed and
    // paid. Months without visible entries are absent.
    async summarizeByPayroll(actor: Actor) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        const rows = await this.repository.listForSummary(actor.companyId, salaryScopeWhere(scope));
        const summaries = new Map<
            string,
            {
                entries: number;
                totals: Map<Currency, { total: Prisma.Decimal; paid: Prisma.Decimal }>;
            }
        >();
        for (const { payrollId, currency, totalAmount, payments } of rows) {
            const summary = summaries.get(payrollId) ?? { entries: 0, totals: new Map() };
            const totals = summary.totals.get(currency) ?? { total: ZERO, paid: ZERO };
            summary.entries += 1;
            summary.totals.set(currency, {
                total: totals.total.add(Prisma.Decimal.max(totalAmount, ZERO)),
                paid: payments.reduce((sum, { amount }) => sum.add(amount), totals.paid),
            });
            summaries.set(payrollId, summary);
        }

        return new Map(
            [...summaries].map(([payrollId, { entries, totals }]) => [
                payrollId,
                {
                    entries,
                    // A currency with nothing owed or paid only adds noise.
                    totals: [...totals]
                        .filter(([, { total, paid }]) => !total.isZero() || !paid.isZero())
                        .map(([currency, { total, paid }]) => ({
                            currency,
                            totalAmount: total.toNumber(),
                            paidAmount: paid.toNumber(),
                        }))
                        .sort((a, b) => a.currency.localeCompare(b.currency)),
                },
            ]),
        );
    }

    async getById(actor: Actor, id: string) {
        const entry = await this.repository.getById(actor.companyId, id);
        if (!entry) notFound();

        const employee = { id: entry.employeeId, companyId: actor.companyId };
        if (!(await this.personalData.mayAccess(actor, employee, "salary", "view"))) notFound();

        const { times, leaves, adjustments, ...rest } = entry;

        return {
            ...serializeEntry(rest),
            lines: groupTimesByType(times),
            leaveLines: groupLeavesByType(leaves),
            adjustments: adjustments.map(({ adjustment }) => ({
                ...adjustment,
                amount: toNumber(adjustment.amount),
            })),
        };
    }

    /* CALLED INSIDE OTHER MODULES' TRANSACTIONS */

    // Called in the transaction that opens a month: one entry per employee of the month, then
    // everything that already belongs to it is pulled in: approved days, approved paid leave days
    // and adjustments effective in the month.
    async createForPayroll(companyId: string, payroll: PayrollPeriod, tx: Client) {
        const { from, to } = payrollMonthInstants(payroll);
        const employeeIds = await this.repository.listMonthEmployees(companyId, payroll, from, tx);
        const salaries = await this.loadSalaries(companyId, employeeIds, payroll.periodEnd, tx);
        await this.repository.createEntries(
            employeeIds.map((employeeId) => ({
                companyId,
                employeeId,
                payrollId: payroll.id,
                currency: monthCurrency(salaries.get(employeeId) ?? [], payroll.periodEnd),
                totalAmount: ZERO,
            })),
            tx,
        );

        const touched = new Set<string>();
        for (const time of await this.repository.listUncountedApprovedTime(
            companyId,
            payroll,
            tx,
        )) {
            touched.add(await this.countTime(companyId, payroll, time, tx));
        }

        for (const request of await this.repository.listPaidLeaveInMonth(companyId, payroll, tx)) {
            const policy = request.balance.timeType.leavePolicy;
            if (!policy) continue;
            const days = workingDays(
                maxDate(dateFromDb(request.startDate), dateFromDb(payroll.periodStart)),
                minDate(
                    dateFromDb(request.endDate),
                    dateFromDb(payroll.periodEnd).subtract({ days: 1 }),
                ),
            ).map(dateToDb);
            for (const entryId of await this.countLeaveDays(
                companyId,
                payroll,
                {
                    leaveRequestId: request.id,
                    employeeId: request.employeeId,
                    timeTypeId: request.timeTypeId,
                    typeName: request.balance.timeType.name,
                    payMultiplier: policy.payMultiplier,
                    days,
                },
                tx,
            )) {
                touched.add(entryId);
            }
        }

        for (const adjustment of await this.repository.listUnlinkedAdjustments(
            companyId,
            from,
            to,
            tx,
        )) {
            const entry = await this.ensureEntry(companyId, adjustment.employeeId, payroll, tx);
            // Mismatched currencies stay unlinked instead of failing the whole month.
            if (entry.currency !== adjustment.currency) continue;
            await this.repository.linkAdjustment(
                {
                    companyId,
                    adjustmentId: adjustment.id,
                    payrollEntryId: entry.id,
                    employeeId: adjustment.employeeId,
                    currency: adjustment.currency,
                },
                tx,
            );
            touched.add(entry.id);
        }

        for (const entryId of touched) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Called when a work day becomes APPROVED, with the payroll of its month opened and locked by
    // the caller.
    async addApprovedDay(companyId: string, payrollId: string, workDayId: string, tx: Client) {
        const payroll = await this.repository.getPayroll(companyId, payrollId, tx);
        if (!payroll) notFound();

        const touched = new Set<string>();
        for (const time of await this.repository.listDayTime(companyId, workDayId, tx)) {
            touched.add(await this.countTime(companyId, payroll, time, tx));
        }
        for (const entryId of touched) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Called when a paid leave request is approved. Days count only in months that already have a
    // payroll; the rest are counted when their month opens. A CLOSED or PAID month refuses (409).
    async addPaidLeave(companyId: string, leave: PaidLeave, tx: Client) {
        const byMonth = new Map<number, Date[]>();
        for (const day of leave.days) {
            const start = payrollMonthOfDate(day).periodStart.getTime();
            byMonth.set(start, [...(byMonth.get(start) ?? []), day]);
        }

        for (const [start, days] of byMonth) {
            const payroll = await this.repository.lockMonthShared(companyId, new Date(start), tx);
            if (!payroll) continue;
            assertOpen(payroll.status);

            const touched = await this.countLeaveDays(companyId, payroll, { ...leave, days }, tx);
            for (const entryId of touched) await this.recalculateTotal(companyId, entryId, tx);
        }
    }

    // Called when an approved leave request is cancelled; its days leave OPEN payrolls only.
    async removePaidLeave(companyId: string, leaveRequestId: string, tx: Client) {
        const days = await this.repository.listLeaveDays(companyId, leaveRequestId, tx);
        for (const day of days) assertOpen(day.payrollEntry.payroll.status);

        await this.repository.deleteLeaveDays(companyId, leaveRequestId, tx);
        const entryIds = new Set(days.map((day) => day.payrollEntryId));
        for (const entryId of entryIds) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Links an adjustment to the payroll of its month and returns the payroll id, or null when the
    // month has no payroll yet (it is linked when the month opens).
    async linkAdjustment(companyId: string, adjustment: AdjustmentToLink, tx: Client) {
        const month = payrollMonthOfInstant(adjustment.effectiveAt);
        const payroll = await this.repository.lockMonthShared(companyId, month.periodStart, tx);
        if (!payroll) return null;
        assertOpen(payroll.status);
        // Opening the month in the same transaction already linked every adjustment effective in
        // it, this one included; linking it again would break the unique adjustment link.
        if (await this.repository.findAdjustmentLink(companyId, adjustment.id, tx)) {
            return payroll.id;
        }

        const entry = await this.ensureEntry(companyId, adjustment.employeeId, payroll, tx);
        if (entry.currency !== adjustment.currency) {
            throw new ApiError(HttpStatus.CONFLICT, PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH);
        }
        await this.repository.linkAdjustment(
            {
                companyId,
                adjustmentId: adjustment.id,
                payrollEntryId: entry.id,
                employeeId: adjustment.employeeId,
                currency: adjustment.currency,
            },
            tx,
        );
        await this.recalculateTotal(companyId, entry.id, tx);

        return payroll.id;
    }

    async unlinkAdjustment(companyId: string, adjustmentId: string, tx: Client) {
        const link = await this.repository.findAdjustmentLink(companyId, adjustmentId, tx);
        if (!link) return;
        assertOpen(link.payrollEntry.payroll.status);

        await this.repository.deleteAdjustmentLink(link.id, tx);
        await this.recalculateTotal(companyId, link.payrollEntryId, tx);
    }

    // Called in the transaction that adds or replaces a salary version effective from `from`
    // until the next active version (`until`, or open-ended): rows dated in that range are
    // re-rated, and months whose currency changed follow it. The caller has made sure no closed
    // payroll is affected; a month with active adjustments in the old currency refuses (409).
    async applySalaryVersion(
        companyId: string,
        employeeId: string,
        from: Date,
        until: Date | null,
        tx: Client,
    ) {
        const entries = await this.repository.listOpenEntriesInRange(
            companyId,
            employeeId,
            from,
            until,
            tx,
        );
        if (!entries.length) return;

        const latestEnd = entries.reduce(
            (end, entry) => (entry.payroll.periodEnd > end ? entry.payroll.periodEnd : end),
            entries[0].payroll.periodEnd,
        );
        const versions =
            (await this.loadSalaries(companyId, [employeeId], latestEnd, tx)).get(employeeId) ?? [];

        for (const entry of entries) {
            const currency = monthCurrency(versions, entry.payroll.periodEnd);
            if (currency !== entry.currency) {
                if (entry._count.adjustments > 0) {
                    throw new ApiError(
                        HttpStatus.CONFLICT,
                        PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH,
                    );
                }
                await this.repository.updateEntryCurrency(entry.id, currency, tx);
            }

            for (const time of entry.times) {
                const hourlyRate = this.rateOn(versions, time.workDate, entry.payroll);
                await this.repository.updateTimeRate(
                    time.timeEntryId,
                    {
                        hourlyRate,
                        amount: calculateRowAmount(time.minutes, time.multiplier, hourlyRate),
                    },
                    tx,
                );
            }
            for (const leave of entry.leaves) {
                const hourlyRate = this.rateOn(versions, leave.leaveDate, entry.payroll);
                await this.repository.updateLeaveRate(
                    { leaveRequestId: leave.leaveRequestId, leaveDate: leave.leaveDate },
                    {
                        hourlyRate,
                        amount: calculateRowAmount(leave.minutes, leave.payMultiplier, hourlyRate),
                    },
                    tx,
                );
            }
            await this.recalculateTotal(companyId, entry.id, tx);
        }
    }

    // PAID payments must equal what each entry owes; a negative total owes nothing.
    async isFullyPaid(companyId: string, payrollId: string, tx: Client) {
        const entries = await this.repository.listEntryPaidAmounts(companyId, payrollId, tx);

        return entries.every(({ totalAmount, payments }) => {
            const paid = payments.reduce((sum, { amount }) => sum.add(amount), ZERO);
            const owed = Prisma.Decimal.max(totalAmount, ZERO);

            return paid.equals(owed);
        });
    }

    async recalculateTotal(companyId: string, payrollEntryId: string, tx: Client) {
        const { rowAmounts, adjustments } = await this.repository.getTotalsInput(
            companyId,
            payrollEntryId,
            tx,
        );
        await this.repository.updateTotal(
            payrollEntryId,
            calculateTotal(rowAmounts, adjustments),
            tx,
        );
    }

    /* HELPERS */

    private async loadSalaries(companyId: string, employeeIds: string[], before: Date, tx: Client) {
        const byEmployee = new Map<string, SalaryVersion[]>();
        for (const { employeeId, ...version } of await this.repository.listSalaries(
            companyId,
            employeeIds,
            before,
            tx,
        )) {
            byEmployee.set(employeeId, [...(byEmployee.get(employeeId) ?? []), version]);
        }

        return byEmployee;
    }

    private rateOn(versions: SalaryVersion[], date: Date, payroll: PayrollPeriod) {
        return calculateHourlyRate(salaryOn(versions, date)?.amount ?? null, payroll.workingHours);
    }

    private async salaryVersionsOf(
        companyId: string,
        employeeId: string,
        payroll: PayrollPeriod,
        tx: Client,
    ) {
        return (
            (await this.loadSalaries(companyId, [employeeId], payroll.periodEnd, tx)).get(
                employeeId,
            ) ?? []
        );
    }

    // Employees hired after the month was opened get their entry on first use.
    private async ensureEntry(
        companyId: string,
        employeeId: string,
        payroll: PayrollPeriod,
        tx: Client,
    ): Promise<EntryRef> {
        const existing = await this.repository.findEntry(companyId, employeeId, payroll.id, tx);
        if (existing) return existing;

        const versions = await this.salaryVersionsOf(companyId, employeeId, payroll, tx);
        return await this.repository.createEntry(
            {
                companyId,
                employeeId,
                payrollId: payroll.id,
                currency: monthCurrency(versions, payroll.periodEnd),
                totalAmount: ZERO,
            },
            tx,
        );
    }

    // Records one time entry of an approved day in the employee's payroll entry, at the rate of
    // the salary in force on that day. The PayrollEntryTime primary key counts it at most once.
    private async countTime(
        companyId: string,
        payroll: PayrollPeriod,
        time: ApprovedTimeRow,
        tx: Client,
    ) {
        const entry = await this.ensureEntry(companyId, time.employeeId, payroll, tx);
        const versions = await this.salaryVersionsOf(companyId, time.employeeId, payroll, tx);
        const hourlyRate = this.rateOn(versions, time.workDay.workDate, payroll);

        await this.repository.createTime(
            {
                timeEntryId: time.id,
                payrollEntryId: entry.id,
                employeeId: time.employeeId,
                timeTypeId: time.typeId,
                companyId,
                workDate: time.workDay.workDate,
                typeName: time.type.timeType.name,
                multiplier: time.type.multiplier,
                minutes: time.minutes,
                hourlyRate,
                amount: calculateRowAmount(time.minutes, time.type.multiplier, hourlyRate),
            },
            tx,
        );

        return entry.id;
    }

    // Records the not yet counted days of a paid leave request that fall in this payroll's month;
    // returns the touched entry ids.
    private async countLeaveDays(
        companyId: string,
        payroll: PayrollPeriod,
        leave: PaidLeave,
        tx: Client,
    ) {
        const counted = new Set(
            (await this.repository.listCountedLeaveDates(companyId, leave.leaveRequestId, tx)).map(
                (day) => day.getTime(),
            ),
        );
        const days = leave.days.filter(
            (day) =>
                day >= payroll.periodStart &&
                day < payroll.periodEnd &&
                !counted.has(day.getTime()),
        );
        if (!days.length) return [];

        const entry = await this.ensureEntry(companyId, leave.employeeId, payroll, tx);
        const versions = await this.salaryVersionsOf(companyId, leave.employeeId, payroll, tx);
        for (const day of days) {
            const hourlyRate = this.rateOn(versions, day, payroll);
            await this.repository.createLeave(
                {
                    leaveRequestId: leave.leaveRequestId,
                    leaveDate: day,
                    payrollEntryId: entry.id,
                    employeeId: leave.employeeId,
                    timeTypeId: leave.timeTypeId,
                    companyId,
                    typeName: leave.typeName,
                    payMultiplier: leave.payMultiplier,
                    minutes: PAID_LEAVE_DAY_MINUTES,
                    hourlyRate,
                    amount: calculateRowAmount(
                        PAID_LEAVE_DAY_MINUTES,
                        leave.payMultiplier,
                        hourlyRate,
                    ),
                },
                tx,
            );
        }

        return [entry.id];
    }
}

export const payrollEntryService = new PayrollEntryService();
