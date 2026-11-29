import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { ApiError } from "#utils/error.util.js";

import {
    MS_PER_HOUR,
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

export function calculateLineAmount(
    hours: Prisma.Decimal,
    multiplier: Prisma.Decimal,
    hourlyRate: Prisma.Decimal,
) {
    return hours.mul(multiplier).mul(hourlyRate).toDecimalPlaces(2);
}

// total = Σ line amounts + Σ bonuses − Σ deductions.
export function calculateTotal(lineAmounts: Prisma.Decimal[], adjustments: LinkedAdjustment[]) {
    const lines = lineAmounts.reduce((sum, amount) => sum.add(amount), ZERO);
    const total = adjustments.reduce(
        (sum, { type, amount }) => (type === "BONUS" ? sum.add(amount) : sum.sub(amount)),
        lines,
    );

    return total.toDecimalPlaces(2);
}

export function durationHours({ startedAt, endedAt }: Pick<ApprovedTime, "startedAt" | "endedAt">) {
    return new Prisma.Decimal(endedAt.getTime() - startedAt.getTime()).div(MS_PER_HOUR);
}

const toNumber = (value: DecimalLike) => Number(value.toString());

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

        return {
            ...serializeEntry(entry),
            lines: entry.lines.map(({ timeEntries, ...line }) => ({
                ...line,
                hours: toNumber(line.hours),
                multiplier: toNumber(line.multiplier),
                hourlyRate: toNumber(line.hourlyRate),
                amount: toNumber(line.amount),
                timeEntries: timeEntries.map(({ hours, timeEntry }) => ({
                    ...timeEntry,
                    hours: toNumber(hours),
                })),
            })),
            adjustments: entry.adjustments.map(({ adjustment }) => ({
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
            touched.add(await this.addHours(companyId, payroll, time, tx));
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
        const payroll = await this.repository.findActivePayrollAt(companyId, time.startedAt, tx);
        if (!payroll) return false;
        assertOpen(payroll.status);

        const entryId = await this.addHours(companyId, payroll, time, tx);
        await this.recalculateTotal(companyId, entryId, tx);

        return true;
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

    // After a period change the working hours differ, so rates, line amounts and totals follow.
    async recalculateForPeriod(companyId: string, payroll: PayrollPeriod, tx: Client) {
        const entries = await this.repository.listEntriesWithLines(companyId, payroll.id, tx);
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
        const { lineAmounts, adjustments } = await this.repository.getTotalsInput(
            companyId,
            payrollEntryId,
            tx,
        );
        await this.repository.updateTotal(
            payrollEntryId,
            calculateTotal(lineAmounts, adjustments),
            tx,
        );
    }

    /* HELPERS */

    private async applyRate(
        companyId: string,
        entry: {
            id: string;
            lines: { id: string; hours: Prisma.Decimal; multiplier: Prisma.Decimal }[];
        },
        data: { hourlyRate: Prisma.Decimal; currency?: Currency },
        tx: Client,
    ) {
        await this.repository.updateEntryRate(entry.id, data, tx);
        for (const line of entry.lines) {
            await this.repository.updateLineRate(
                line.id,
                {
                    hourlyRate: data.hourlyRate,
                    amount: calculateLineAmount(line.hours, line.multiplier, data.hourlyRate),
                },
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

    private async addHours(
        companyId: string,
        payroll: PayrollPeriod,
        time: ApprovedTime,
        tx: Client,
    ) {
        const entry = await this.ensureEntry(companyId, time.employeeId, payroll, tx);
        // A time entry is counted at most once: its link row has timeEntryId as primary key.
        if (await this.repository.findTimeLink(time.id, tx)) return entry.id;

        const type = await this.repository.getTimeType(companyId, time.typeId, tx);
        if (!type) throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_ENTRY_MESSAGES.NOT_FOUND);

        const added = durationHours(time).toDecimalPlaces(2);
        const line = await this.repository.findLine(entry.id, time.typeId, tx);
        const hours = line ? line.hours.add(added) : added;
        const amount = calculateLineAmount(hours, type.multiplier, entry.hourlyRate);

        let lineId: string;
        if (line) {
            await this.repository.updateLine(line.id, { hours, amount }, tx);
            lineId = line.id;
        } else {
            const created = await this.repository.createLine(
                {
                    companyId,
                    payrollEntryId: entry.id,
                    timeTypeId: time.typeId,
                    typeName: type.name,
                    hours,
                    multiplier: type.multiplier,
                    hourlyRate: entry.hourlyRate,
                    amount,
                },
                tx,
            );
            lineId = created.id;
        }
        await this.repository.createTimeLink(
            { timeEntryId: time.id, lineId, companyId, hours: added },
            tx,
        );

        return entry.id;
    }
}

export const payrollEntryService = new PayrollEntryService();
