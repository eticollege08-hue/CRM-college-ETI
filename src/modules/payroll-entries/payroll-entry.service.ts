import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { ApiError } from "#utils/error.util.js";
import { dateFromDb } from "#utils/leave-accrual.util.js";
import { workDayStart } from "#utils/work-date.util.js";

import {
    MINUTES_PER_HOUR,
    PAID_LEAVE_DAY_MINUTES,
    PAYROLL_DEFAULT_CURRENCY,
    PAYROLL_ENTRY_MESSAGES,
} from "./payroll-entry.constants.js";
import { payrollEntryRepository } from "./payroll-entry.repository.js";

import type { Currency, PayrollStatus } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { JWT } from "#types/common.types.js";
import type { PayrollEntryRepository } from "./payroll-entry.repository.js";
import type {
    AdjustmentToLink,
    ApprovedTime,
    LinkedAdjustment,
    PaidLeave,
    PayrollPeriod,
} from "./payroll-entry.types.js";

type Client = Prisma.TransactionClient;
type Actor = Pick<JWT, "userId" | "role" | "companyId">;

// Amounts of CLOSED and PAID payrolls are final; changes need the payroll reopened first.
function assertOpen(status: PayrollStatus) {
    if (status !== "OPEN") {
        throw new ApiError(HttpStatus.CONFLICT, PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN);
    }
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_ENTRY_MESSAGES.NOT_FOUND);
}
type Salary = { salary: Prisma.Decimal | null; currency: Currency | null } | null;
type DecimalLike = { toString(): string };

const ZERO = new Prisma.Decimal(0);

// hourlyRate = salary / working hours of the payroll period; 0 without salary or hours.
export function calculateHourlyRate(salary: Prisma.Decimal | null, workingHours: number) {
    if (!salary || workingHours <= 0) return ZERO;

    return salary.div(workingHours).toDecimalPlaces(4);
}

// Amount of one counted time entry: minutes / 60 × multiplier × rate, rounded once at the end.
export function calculateTimeAmount(
    minutes: number,
    multiplier: Prisma.Decimal,
    hourlyRate: Prisma.Decimal,
) {
    return new Prisma.Decimal(minutes)
        .mul(multiplier)
        .mul(hourlyRate)
        .div(MINUTES_PER_HOUR)
        .toDecimalPlaces(2);
}

export function minutesToHours(minutes: number) {
    return new Prisma.Decimal(minutes).div(MINUTES_PER_HOUR).toDecimalPlaces(2).toNumber();
}

// total = Σ counted time amounts + Σ bonuses − Σ deductions.
export function calculateTotal(timeAmounts: Prisma.Decimal[], adjustments: LinkedAdjustment[]) {
    const times = timeAmounts.reduce((sum, amount) => sum.add(amount), ZERO);
    const total = adjustments.reduce(
        (sum, { type, amount }) => (type === "BONUS" ? sum.add(amount) : sum.sub(amount)),
        times,
    );

    return total.toDecimalPlaces(2);
}

type CountedTime = {
    timeTypeId: string;
    typeName: string;
    minutes: number;
    multiplier: DecimalLike;
    amount: DecimalLike;
    timeEntry: { id: string; workDate: Date; projectId: string };
};

// Per-type totals for display, built from the counted entries so they can never disagree.
export function groupTimesByType(times: CountedTime[], hourlyRate: DecimalLike) {
    const groups = new Map<
        string,
        {
            timeTypeId: string;
            typeName: string;
            multiplier: number;
            hourlyRate: number;
            minutes: number;
            amount: Prisma.Decimal;
            timeEntries: (Omit<CountedTime["timeEntry"], "workDate"> & {
                workDate: string;
                minutes: number;
                hours: number;
                amount: number;
            })[];
        }
    >();

    for (const time of times) {
        const group = groups.get(time.timeTypeId) ?? {
            timeTypeId: time.timeTypeId,
            typeName: time.typeName,
            multiplier: toNumber(time.multiplier),
            hourlyRate: toNumber(hourlyRate),
            minutes: 0,
            amount: ZERO,
            timeEntries: [],
        };
        group.minutes += time.minutes;
        group.amount = group.amount.add(time.amount.toString());
        group.timeEntries.push({
            ...time.timeEntry,
            workDate: dateFromDb(time.timeEntry.workDate).toString(),
            minutes: time.minutes,
            hours: minutesToHours(time.minutes),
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
    amount: DecimalLike;
};

// Paid leave per type for display, built from the counted days like the time lines.
export function groupLeavesByType(leaves: CountedLeave[], hourlyRate: DecimalLike) {
    const groups = new Map<
        string,
        {
            timeTypeId: string;
            typeName: string;
            payMultiplier: number;
            hourlyRate: number;
            minutes: number;
            amount: Prisma.Decimal;
            leaveDays: { leaveRequestId: string; leaveDate: string; amount: number }[];
        }
    >();

    for (const leave of leaves) {
        const group = groups.get(leave.timeTypeId) ?? {
            timeTypeId: leave.timeTypeId,
            typeName: leave.typeName,
            payMultiplier: toNumber(leave.payMultiplier),
            hourlyRate: toNumber(hourlyRate),
            minutes: 0,
            amount: ZERO,
            leaveDays: [],
        };
        group.minutes += leave.minutes;
        group.amount = group.amount.add(leave.amount.toString());
        group.leaveDays.push({
            leaveRequestId: leave.leaveRequestId,
            leaveDate: dateFromDb(leave.leaveDate).toString(),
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

function toNumber(value: DecimalLike) {
    return Number(value.toString());
}

function serializeEntry<T extends { totalAmount: DecimalLike; hourlyRate: DecimalLike }>(entry: T) {
    return {
        ...entry,
        totalAmount: toNumber(entry.totalAmount),
        hourlyRate: toNumber(entry.hourlyRate),
    };
}

function entryData(companyId: string, employeeId: string, payroll: PayrollPeriod, salary: Salary) {
    return {
        companyId,
        employeeId,
        payrollId: payroll.id,
        currency: salary?.currency ?? PAYROLL_DEFAULT_CURRENCY,
        hourlyRate: calculateHourlyRate(salary?.salary ?? null, payroll.workingHours),
        totalAmount: ZERO,
    };
}

export class PayrollEntryService {
    constructor(
        private readonly repository: PayrollEntryRepository = payrollEntryRepository,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
    ) {}

    /* READ API */

    // Entries reveal pay, so reading follows the salary view rule of employeePersonalDataService.
    async listByPayroll(actor: Actor, payrollId: string) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        const rows = await this.repository.listByPayroll(
            actor.companyId,
            payrollId,
            salaryScopeWhere(scope),
        );

        return rows.map(serializeEntry);
    }

    async getById(actor: Actor, id: string) {
        const entry = await this.repository.getById(actor.companyId, id);
        if (!entry) notFound();

        const employee = { id: entry.employeeId, companyId: actor.companyId };
        if (!(await this.personalData.mayAccess(actor, employee, "salary", "view"))) notFound();

        const { times, leaves, adjustments, ...rest } = entry;

        return {
            ...serializeEntry(rest),
            lines: groupTimesByType(times, entry.hourlyRate),
            leaveLines: groupLeavesByType(leaves, entry.hourlyRate),
            adjustments: adjustments.map(({ adjustment }) => ({
                ...adjustment,
                amount: toNumber(adjustment.amount),
            })),
        };
    }

    /* CALLED INSIDE OTHER MODULES' TRANSACTIONS */

    // One entry per employee who worked in the period (not dismissed before it started);
    // approved time and unlinked adjustments already in the period are pulled in too.
    async createForPayroll(companyId: string, payroll: PayrollPeriod, tx: Client) {
        const employees = await this.repository.listPeriodEmployeeSalaries(
            companyId,
            payroll.periodStart,
            tx,
        );
        await this.repository.createEntries(
            employees.map((employee) =>
                entryData(companyId, employee.id, payroll, employee.compensation),
            ),
            tx,
        );

        const touched = new Set<string>();
        const times = await this.repository.listApprovedTime(
            companyId,
            payroll.periodStart,
            payroll.periodEnd,
            tx,
        );
        for (const time of times) {
            touched.add(await this.countTime(companyId, payroll, time, tx));
        }

        const adjustments = await this.repository.listUnlinkedAdjustments(
            companyId,
            payroll.periodStart,
            payroll.periodEnd,
            tx,
        );
        for (const adjustment of adjustments) {
            const entry = await this.ensureEntry(companyId, adjustment.employeeId, payroll, tx);
            // Mismatched currencies stay unlinked instead of failing the whole payroll.
            if (entry.currency !== adjustment.currency) continue;
            await this.repository.linkAdjustment(companyId, adjustment.id, entry.id, tx);
            touched.add(entry.id);
        }

        for (const entryId of touched) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Called when a time entry becomes APPROVED; returns false if no payroll covers it yet.
    async addApprovedTime(companyId: string, time: ApprovedTime, tx: Client) {
        const payroll = await this.repository.findActivePayrollAt(
            companyId,
            workDayStart(time.workDate),
            tx,
        );
        if (!payroll) return false;
        assertOpen(payroll.status);

        const entryId = await this.countTime(companyId, payroll, time, tx);
        await this.recalculateTotal(companyId, entryId, tx);

        return true;
    }

    // Called when a paid leave request is approved. Each day goes to the payroll containing its
    // start, which the caller has opened; a CLOSED or PAID one refuses the approval (409).
    async addPaidLeave(companyId: string, leave: PaidLeave, tx: Client) {
        const counted = new Set(
            (await this.repository.listCountedLeaveDates(companyId, leave.leaveRequestId, tx)).map(
                (day) => day.getTime(),
            ),
        );
        const touched = new Set<string>();
        for (const day of leave.days) {
            if (counted.has(day.getTime())) continue;

            const payroll = await this.repository.findActivePayrollAt(
                companyId,
                workDayStart(day),
                tx,
            );
            if (!payroll) {
                throw new ApiError(HttpStatus.CONFLICT, PAYROLL_ENTRY_MESSAGES.NO_PAYROLL);
            }
            assertOpen(payroll.status);

            const entry = await this.ensureEntry(companyId, leave.employeeId, payroll, tx);
            await this.repository.createLeave(
                {
                    leaveRequestId: leave.leaveRequestId,
                    leaveDate: day,
                    payrollEntryId: entry.id,
                    timeTypeId: leave.timeTypeId,
                    companyId,
                    typeName: leave.typeName,
                    payMultiplier: leave.payMultiplier,
                    minutes: PAID_LEAVE_DAY_MINUTES,
                    amount: calculateTimeAmount(
                        PAID_LEAVE_DAY_MINUTES,
                        leave.payMultiplier,
                        entry.hourlyRate,
                    ),
                },
                tx,
            );
            touched.add(entry.id);
        }

        for (const entryId of touched) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Called when an approved leave request is cancelled; its days leave OPEN payrolls only.
    async removePaidLeave(companyId: string, leaveRequestId: string, tx: Client) {
        const days = await this.repository.listLeaveDays(companyId, leaveRequestId, tx);
        for (const day of days) assertOpen(day.payrollEntry.payroll.status);

        await this.repository.deleteLeaveDays(companyId, leaveRequestId, tx);
        const entryIds = new Set(days.map((day) => day.payrollEntryId));
        for (const entryId of entryIds) await this.recalculateTotal(companyId, entryId, tx);
    }

    // Returns the payroll id, or null when no active payroll covers effectiveAt.
    async linkAdjustment(companyId: string, adjustment: AdjustmentToLink, tx: Client) {
        const payroll = await this.repository.findActivePayrollAt(
            companyId,
            adjustment.effectiveAt,
            tx,
        );
        if (!payroll) return null;
        assertOpen(payroll.status);

        const entry = await this.ensureEntry(companyId, adjustment.employeeId, payroll, tx);
        if (entry.currency !== adjustment.currency) {
            throw new ApiError(HttpStatus.CONFLICT, PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH);
        }
        await this.repository.linkAdjustment(companyId, adjustment.id, entry.id, tx);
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

    // After a period change the working hours differ, so rates, time amounts and totals follow.
    async recalculateForPeriod(companyId: string, payroll: PayrollPeriod, tx: Client) {
        const entries = await this.repository.listEntriesWithTimes(companyId, payroll.id, tx);
        for (const entry of entries) {
            const salary = await this.repository.getEmployeeSalary(companyId, entry.employeeId, tx);
            const hourlyRate = calculateHourlyRate(salary?.salary ?? null, payroll.workingHours);
            await this.applyRate(companyId, entry, { hourlyRate }, tx);
        }
    }

    // Called in the same transaction as a salary change. The whole open period takes the new
    // rate; entries with approved/paid payments keep theirs (see listOpenEntriesForEmployee),
    // and so do entries whose linked adjustments would end up in another currency.
    async applySalaryChange(
        companyId: string,
        employeeId: string,
        salary: { salary: Prisma.Decimal | null; currency: Currency | null },
        tx: Client,
        now = new Date(),
    ) {
        const entries = await this.repository.listOpenEntriesForEmployee(
            companyId,
            employeeId,
            now,
            tx,
        );
        // Same fallback as entries created without compensation currency.
        const currency = salary.currency ?? PAYROLL_DEFAULT_CURRENCY;
        for (const entry of entries) {
            const currencyChanged = entry.currency !== currency;
            if (currencyChanged && entry._count.adjustments > 0) continue;

            const hourlyRate = calculateHourlyRate(salary.salary, entry.payroll.workingHours);
            await this.applyRate(
                companyId,
                entry,
                { hourlyRate, ...(currencyChanged ? { currency } : {}) },
                tx,
            );
        }
    }

    async hasLinkedData(companyId: string, payrollId: string, tx: Client) {
        return await this.repository.hasLinkedData(companyId, payrollId, tx);
    }

    // True when no payroll covers the moment or the covering one is still OPEN.
    async isPeriodOpen(companyId: string, at: Date, tx: Client) {
        const payroll = await this.repository.findActivePayrollAt(companyId, at, tx);

        return !payroll || payroll.status === "OPEN";
    }

    async hasPendingTime(companyId: string, payroll: PayrollPeriod, tx: Client) {
        return await this.repository.hasPendingTime(
            companyId,
            payroll.periodStart,
            payroll.periodEnd,
            tx,
        );
    }

    async hasNonRejectedPayments(companyId: string, payrollId: string, tx: Client) {
        return await this.repository.hasNonRejectedPayments(companyId, payrollId, tx);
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

    async deleteForPayroll(companyId: string, payrollId: string, tx: Client) {
        await this.repository.deleteEntries(companyId, payrollId, tx);
    }

    async recalculateTotal(companyId: string, payrollEntryId: string, tx: Client) {
        const { timeAmounts, adjustments } = await this.repository.getTotalsInput(
            companyId,
            payrollEntryId,
            tx,
        );
        await this.repository.updateTotal(
            payrollEntryId,
            calculateTotal(timeAmounts, adjustments),
            tx,
        );
    }

    /* HELPERS */

    private async applyRate(
        companyId: string,
        entry: {
            id: string;
            times: { timeEntryId: string; minutes: number; multiplier: Prisma.Decimal }[];
            leaves: {
                leaveRequestId: string;
                leaveDate: Date;
                minutes: number;
                payMultiplier: Prisma.Decimal;
            }[];
        },
        data: { hourlyRate: Prisma.Decimal; currency?: Currency },
        tx: Client,
    ) {
        await this.repository.updateEntryRate(entry.id, data, tx);
        for (const time of entry.times) {
            await this.repository.updateTimeAmount(
                time.timeEntryId,
                calculateTimeAmount(time.minutes, time.multiplier, data.hourlyRate),
                tx,
            );
        }
        for (const leave of entry.leaves) {
            await this.repository.updateLeaveAmount(
                { leaveRequestId: leave.leaveRequestId, leaveDate: leave.leaveDate },
                calculateTimeAmount(leave.minutes, leave.payMultiplier, data.hourlyRate),
                tx,
            );
        }
        await this.recalculateTotal(companyId, entry.id, tx);
    }

    // Employees hired after the payroll was created get their entry on first use.
    private async ensureEntry(
        companyId: string,
        employeeId: string,
        payroll: PayrollPeriod,
        tx: Client,
    ) {
        const existing = await this.repository.findEntry(companyId, employeeId, payroll.id, tx);
        if (existing) return existing;

        const salary = await this.repository.getEmployeeSalary(companyId, employeeId, tx);
        return await this.repository.createEntry(
            entryData(companyId, employeeId, payroll, salary),
            tx,
        );
    }

    // Records one approved time entry in the employee's payroll entry, at most once: the
    // PayrollEntryTime primary key is the time entry id.
    private async countTime(
        companyId: string,
        payroll: PayrollPeriod,
        time: ApprovedTime,
        tx: Client,
    ) {
        const entry = await this.ensureEntry(companyId, time.employeeId, payroll, tx);
        if (await this.repository.isTimeCounted(time.id, tx)) return entry.id;

        const type = await this.repository.getTimeType(companyId, time.typeId, tx);
        if (!type) throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_ENTRY_MESSAGES.NOT_FOUND);

        await this.repository.createTime(
            {
                timeEntryId: time.id,
                payrollEntryId: entry.id,
                timeTypeId: time.typeId,
                companyId,
                typeName: type.name,
                multiplier: type.multiplier,
                minutes: time.minutes,
                amount: calculateTimeAmount(time.minutes, type.multiplier, entry.hourlyRate),
            },
            tx,
        );

        return entry.id;
    }
}

export const payrollEntryService = new PayrollEntryService();
