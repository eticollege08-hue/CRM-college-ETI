import prisma from "#config/prisma.config.js";

import type { Currency, PayrollStatus, Prisma, PrismaClient } from "@prisma/client";
import type { PayrollPeriod } from "./payroll-entry.types.js";

type Client = Prisma.TransactionClient;

// Each counted time entry of the payroll entry; grouped by type in the service.
const timeSelect = {
    timeEntryId: true,
    timeTypeId: true,
    workDate: true,
    typeName: true,
    minutes: true,
    multiplier: true,
    hourlyRate: true,
    amount: true,
    timeEntry: { select: { projectId: true, workDayId: true } },
} satisfies Prisma.PayrollEntryTimeSelect;

// Each counted paid leave day of the payroll entry; grouped by leave type in the service.
const leaveSelect = {
    leaveRequestId: true,
    leaveDate: true,
    timeTypeId: true,
    typeName: true,
    minutes: true,
    payMultiplier: true,
    hourlyRate: true,
    amount: true,
} satisfies Prisma.PayrollEntryLeaveSelect;

const entrySelect = {
    id: true,
    employeeId: true,
    payrollId: true,
    totalAmount: true,
    currency: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EmployeePayrollEntrySelect;

// The payroll month page: who the entry is for and every payment made against it.
const entryListSelect = {
    ...entrySelect,
    employee: { select: { fullName: true, position: true } },
    payments: { select: { amount: true, status: true } },
} satisfies Prisma.EmployeePayrollEntrySelect;

const entryDetailsSelect = {
    ...entrySelect,
    times: { select: timeSelect, orderBy: [{ workDate: "asc" }, { timeEntryId: "asc" }] },
    leaves: { select: leaveSelect, orderBy: [{ leaveDate: "asc" }, { leaveRequestId: "asc" }] },
    adjustments: {
        select: {
            adjustment: {
                select: { id: true, type: true, amount: true, currency: true, reason: true },
            },
        },
    },
} satisfies Prisma.EmployeePayrollEntrySelect;

// What counting one time entry needs: the approved day's date and the type's snapshot values.
// Inactive type versions are included: an approved entry keeps the multiplier it was logged with.
const approvedTimeSelect = {
    id: true,
    employeeId: true,
    typeId: true,
    minutes: true,
    workDay: { select: { workDate: true } },
    type: { select: { multiplier: true, timeType: { select: { name: true } } } },
} satisfies Prisma.EmployeeTimeEntrySelect;

export type ApprovedTimeRow = Prisma.EmployeeTimeEntryGetPayload<{
    select: typeof approvedTimeSelect;
}>;

const payrollPeriodSelect = {
    id: true,
    periodStart: true,
    periodEnd: true,
    workingHours: true,
} satisfies Prisma.EmployeePayrollSelect;

// Everything the own-salary pages show for one employee: counted rows, active adjustments with
// their moment, and payments. Adjustments are read through the link, so only counted ones appear.
const ownHistorySelect = {
    id: true,
    totalAmount: true,
    currency: true,
    payroll: { select: { periodStart: true, workingHours: true, status: true } },
    times: { select: { minutes: true, multiplier: true, hourlyRate: true, amount: true } },
    leaves: { select: { minutes: true, payMultiplier: true, hourlyRate: true, amount: true } },
    adjustments: {
        where: { adjustment: { isActive: true } },
        select: {
            adjustment: { select: { type: true, amount: true, effectiveAt: true } },
        },
    },
    payments: {
        where: { status: "PAID" },
        select: { amount: true, paidAt: true },
    },
} satisfies Prisma.EmployeePayrollEntrySelect;

function sqlDate(value: Date) {
    return value.toISOString().slice(0, 10);
}

export class PayrollEntryRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async listByPayroll(
        companyId: string,
        payrollId: string,
        employeeScope: Prisma.EmployeeWhereInput,
    ) {
        return await this.db.employeePayrollEntry.findMany({
            where: { companyId, payrollId, employee: employeeScope },
            select: entryListSelect,
            orderBy: [{ employee: { fullName: "asc" } }, { employeeId: "asc" }],
        });
    }

    // Every entry of the company with its paid payments, for per-month totals.
    async listForSummary(companyId: string, employeeScope: Prisma.EmployeeWhereInput) {
        return await this.db.employeePayrollEntry.findMany({
            where: { companyId, employee: employeeScope },
            select: {
                payrollId: true,
                currency: true,
                totalAmount: true,
                payments: { where: { status: "PAID" }, select: { amount: true } },
            },
        });
    }

    async listOwnHistory(companyId: string, employeeId: string) {
        return await this.db.employeePayrollEntry.findMany({
            where: { companyId, employeeId },
            select: ownHistorySelect,
            orderBy: [{ payroll: { periodStart: "asc" } }],
        });
    }

    async getById(companyId: string, id: string) {
        return await this.db.employeePayrollEntry.findFirst({
            where: { id, companyId },
            select: entryDetailsSelect,
        });
    }

    async getPayroll(companyId: string, id: string, tx: Client) {
        return await tx.employeePayroll.findFirst({
            where: { id, companyId },
            select: payrollPeriodSelect,
        });
    }

    // The payroll of a month under the shared lock (see PayrollRepository.lockMonthShared), so a
    // concurrent close waits until the rows added here are committed.
    async lockMonthShared(companyId: string, periodStart: Date, tx: Client) {
        const rows = await tx.$queryRaw<{ id: string; status: PayrollStatus }[]>`
            SELECT "id", "status"::text AS "status"
            FROM "employee_payroll"
            WHERE "company_id" = ${companyId} AND "period_start" = ${sqlDate(periodStart)}::date
            FOR SHARE`;
        const locked = rows[0];
        if (!locked) return null;

        const payroll = await this.getPayroll(companyId, locked.id, tx);

        return payroll ? { ...payroll, status: locked.status } : null;
    }

    // Employees of the month: hired before it ends and not dismissed before it starts.
    async listMonthEmployees(
        companyId: string,
        payroll: PayrollPeriod,
        startsAt: Date,
        tx: Client,
    ) {
        const employees = await tx.employee.findMany({
            where: {
                companyId,
                hireDate: { lt: payroll.periodEnd },
                OR: [{ deletedAt: null }, { deletedAt: { gt: startsAt } }],
            },
            select: { id: true },
        });

        return employees.map(({ id }) => id);
    }

    // Active salary versions that may apply before `before`, oldest first.
    async listSalaries(companyId: string, employeeIds: string[], before: Date, tx: Client) {
        return await tx.employeeSalary.findMany({
            where: {
                companyId,
                employeeId: { in: employeeIds },
                supersededAt: null,
                effectiveFrom: { lt: before },
            },
            select: { employeeId: true, amount: true, currency: true, effectiveFrom: true },
            orderBy: [{ effectiveFrom: "asc" }],
        });
    }

    async createEntries(data: Prisma.EmployeePayrollEntryCreateManyInput[], tx: Client) {
        await tx.employeePayrollEntry.createMany({ data, skipDuplicates: true });
    }

    async findEntry(companyId: string, employeeId: string, payrollId: string, tx: Client) {
        return await tx.employeePayrollEntry.findFirst({
            where: { companyId, employeeId, payrollId },
            select: { id: true, currency: true },
        });
    }

    async createEntry(data: Prisma.EmployeePayrollEntryCreateManyInput, tx: Client) {
        return await tx.employeePayrollEntry.create({
            data,
            select: { id: true, currency: true },
        });
    }

    // Approved time of the month not counted in any payroll entry yet.
    async listUncountedApprovedTime(companyId: string, payroll: PayrollPeriod, tx: Client) {
        return await tx.employeeTimeEntry.findMany({
            where: {
                companyId,
                payrollTime: null,
                workDay: {
                    status: "APPROVED",
                    workDate: { gte: payroll.periodStart, lt: payroll.periodEnd },
                },
            },
            select: approvedTimeSelect,
            orderBy: [{ employeeId: "asc" }, { id: "asc" }],
        });
    }

    async listDayTime(companyId: string, workDayId: string, tx: Client) {
        return await tx.employeeTimeEntry.findMany({
            where: { companyId, workDayId, payrollTime: null },
            select: approvedTimeSelect,
            orderBy: { id: "asc" },
        });
    }

    async createTime(data: Prisma.PayrollEntryTimeCreateManyInput, tx: Client) {
        await tx.payrollEntryTime.create({ data });
    }

    // Approved (or already completed) paid leave touching the month, with what counting needs.
    async listPaidLeaveInMonth(companyId: string, payroll: PayrollPeriod, tx: Client) {
        return await tx.employeeLeaveRequest.findMany({
            where: {
                companyId,
                status: { in: ["APPROVED", "COMPLETED"] },
                startDate: { lt: payroll.periodEnd },
                endDate: { gte: payroll.periodStart },
                balance: { timeType: { leavePolicy: { isPaid: true } } },
            },
            select: {
                id: true,
                employeeId: true,
                timeTypeId: true,
                startDate: true,
                endDate: true,
                balance: {
                    select: {
                        timeType: {
                            select: {
                                name: true,
                                leavePolicy: { select: { payMultiplier: true } },
                            },
                        },
                    },
                },
            },
        });
    }

    // Already counted days of the request; a day is counted at most once (primary key).
    async listCountedLeaveDates(companyId: string, leaveRequestId: string, tx: Client) {
        const rows = await tx.payrollEntryLeave.findMany({
            where: { companyId, leaveRequestId },
            select: { leaveDate: true },
        });

        return rows.map((row) => row.leaveDate);
    }

    async createLeave(data: Prisma.PayrollEntryLeaveCreateManyInput, tx: Client) {
        await tx.payrollEntryLeave.create({ data });
    }

    async listLeaveDays(companyId: string, leaveRequestId: string, tx: Client) {
        return await tx.payrollEntryLeave.findMany({
            where: { companyId, leaveRequestId },
            select: {
                payrollEntryId: true,
                payrollEntry: { select: { payroll: { select: { status: true } } } },
            },
        });
    }

    async deleteLeaveDays(companyId: string, leaveRequestId: string, tx: Client) {
        await tx.payrollEntryLeave.deleteMany({ where: { companyId, leaveRequestId } });
    }

    async listUnlinkedAdjustments(companyId: string, from: Date, to: Date, tx: Client) {
        return await tx.employeeFinancialAdjustment.findMany({
            where: {
                companyId,
                isActive: true,
                effectiveAt: { gte: from, lt: to },
                payrollEntryAdjustments: { none: {} },
            },
            select: { id: true, employeeId: true, currency: true, effectiveAt: true },
        });
    }

    async linkAdjustment(
        data: {
            companyId: string;
            adjustmentId: string;
            payrollEntryId: string;
            employeeId: string;
            currency: Currency;
        },
        tx: Client,
    ) {
        await tx.payrollEntryAdjustment.create({ data });
    }

    async findAdjustmentLink(companyId: string, adjustmentId: string, tx: Client) {
        return await tx.payrollEntryAdjustment.findFirst({
            where: { companyId, adjustmentId },
            select: {
                id: true,
                payrollEntryId: true,
                payrollEntry: { select: { payroll: { select: { status: true } } } },
            },
        });
    }

    async deleteAdjustmentLink(id: string, tx: Client) {
        await tx.payrollEntryAdjustment.delete({ where: { id } });
    }

    async getTotalsInput(companyId: string, payrollEntryId: string, tx: Client) {
        const [times, leaves, links] = await Promise.all([
            tx.payrollEntryTime.findMany({
                where: { companyId, payrollEntryId },
                select: { amount: true },
            }),
            tx.payrollEntryLeave.findMany({
                where: { companyId, payrollEntryId },
                select: { amount: true },
            }),
            tx.payrollEntryAdjustment.findMany({
                where: { companyId, payrollEntryId, adjustment: { isActive: true } },
                select: { adjustment: { select: { type: true, amount: true } } },
            }),
        ]);

        return {
            rowAmounts: [...times, ...leaves].map((counted) => counted.amount),
            adjustments: links.map((link) => link.adjustment),
        };
    }

    async updateTotal(id: string, totalAmount: Prisma.Decimal, tx: Client) {
        await tx.employeePayrollEntry.update({ where: { id }, data: { totalAmount } });
    }

    // Entries of OPEN payrolls of the employee whose month overlaps [from, until), with the rows
    // dated in that range: what a salary version from `from` re-rates.
    async listOpenEntriesInRange(
        companyId: string,
        employeeId: string,
        from: Date,
        until: Date | null,
        tx: Client,
    ) {
        const dates = { gte: from, ...(until ? { lt: until } : {}) };

        return await tx.employeePayrollEntry.findMany({
            where: {
                companyId,
                employeeId,
                payroll: {
                    status: "OPEN",
                    periodEnd: { gt: from },
                    ...(until ? { periodStart: { lt: until } } : {}),
                },
            },
            select: {
                id: true,
                currency: true,
                payroll: { select: payrollPeriodSelect },
                times: {
                    where: { workDate: dates },
                    select: { timeEntryId: true, workDate: true, minutes: true, multiplier: true },
                },
                leaves: {
                    where: { leaveDate: dates },
                    select: {
                        leaveRequestId: true,
                        leaveDate: true,
                        minutes: true,
                        payMultiplier: true,
                    },
                },
                _count: { select: { adjustments: { where: { adjustment: { isActive: true } } } } },
            },
        });
    }

    async updateEntryCurrency(id: string, currency: Currency, tx: Client) {
        await tx.employeePayrollEntry.update({ where: { id }, data: { currency } });
    }

    async updateTimeRate(
        timeEntryId: string,
        data: { hourlyRate: Prisma.Decimal; amount: Prisma.Decimal },
        tx: Client,
    ) {
        await tx.payrollEntryTime.update({ where: { timeEntryId }, data });
    }

    async updateLeaveRate(
        key: { leaveRequestId: string; leaveDate: Date },
        data: { hourlyRate: Prisma.Decimal; amount: Prisma.Decimal },
        tx: Client,
    ) {
        await tx.payrollEntryLeave.update({ where: { leaveRequestId_leaveDate: key }, data });
    }

    async listEntryPaidAmounts(companyId: string, payrollId: string, tx: Client) {
        return await tx.employeePayrollEntry.findMany({
            where: { companyId, payrollId },
            select: {
                totalAmount: true,
                payments: { where: { status: "PAID" }, select: { amount: true } },
            },
        });
    }
}

export const payrollEntryRepository = new PayrollEntryRepository();
