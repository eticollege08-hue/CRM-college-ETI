import prisma from "#config/prisma.config.js";
import { workDatesStartingIn } from "#utils/work-date.util.js";

import type { Currency, Prisma, PrismaClient } from "@prisma/client";

// Each approved time entry counted in the payroll entry; grouped by type in the service.
const timeSelect = {
    timeTypeId: true,
    typeName: true,
    minutes: true,
    multiplier: true,
    amount: true,
    timeEntry: { select: { id: true, workDate: true, projectId: true } },
} satisfies Prisma.PayrollEntryTimeSelect;

// Each paid leave day counted in the payroll entry; grouped by leave type in the service.
const leaveSelect = {
    leaveRequestId: true,
    leaveDate: true,
    timeTypeId: true,
    typeName: true,
    minutes: true,
    payMultiplier: true,
    amount: true,
} satisfies Prisma.PayrollEntryLeaveSelect;

const entrySelect = {
    id: true,
    employeeId: true,
    payrollId: true,
    totalAmount: true,
    currency: true,
    hourlyRate: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EmployeePayrollEntrySelect;

const entryDetailsSelect = {
    ...entrySelect,
    times: { select: timeSelect, orderBy: { timeEntry: { workDate: "asc" } } },
    leaves: { select: leaveSelect, orderBy: [{ leaveDate: "asc" }, { leaveRequestId: "asc" }] },
    adjustments: {
        select: {
            adjustment: {
                select: { id: true, type: true, amount: true, currency: true, reason: true },
            },
        },
    },
} satisfies Prisma.EmployeePayrollEntrySelect;

// What re-rating a counted leave day needs.
const countedLeaveSelect = {
    leaveRequestId: true,
    leaveDate: true,
    minutes: true,
    payMultiplier: true,
} satisfies Prisma.PayrollEntryLeaveSelect;

type Client = Prisma.TransactionClient;

export class PayrollEntryRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async listByPayroll(
        companyId: string,
        payrollId: string,
        employeeScope: Prisma.EmployeeWhereInput,
    ) {
        return await this.db.employeePayrollEntry.findMany({
            where: { companyId, payrollId, payroll: { isActive: true }, employee: employeeScope },
            select: entrySelect,
            orderBy: [{ employeeId: "asc" }],
        });
    }

    async getById(companyId: string, id: string) {
        return await this.db.employeePayrollEntry.findFirst({
            where: { id, companyId, payroll: { isActive: true } },
            select: entryDetailsSelect,
        });
    }

    // Active payroll periods are half-open and never overlap, so at most one matches.
    async findActivePayrollAt(companyId: string, at: Date, tx: Client) {
        return await tx.employeePayroll.findFirst({
            where: { companyId, isActive: true, periodStart: { lte: at }, periodEnd: { gt: at } },
            select: {
                id: true,
                periodStart: true,
                periodEnd: true,
                workingHours: true,
                status: true,
            },
        });
    }

    // Employees dismissed during the period still need their pay for the days they worked.
    async listPeriodEmployeeSalaries(companyId: string, periodStart: Date, tx: Client) {
        return await tx.employee.findMany({
            where: { companyId, OR: [{ deletedAt: null }, { deletedAt: { gt: periodStart } }] },
            select: { id: true, compensation: { select: { salary: true, currency: true } } },
        });
    }

    async getEmployeeSalary(companyId: string, employeeId: string, tx: Client) {
        return await tx.employeeCompensation.findFirst({
            where: { employeeId, companyId },
            select: { salary: true, currency: true },
        });
    }

    async createEntries(data: Prisma.EmployeePayrollEntryCreateManyInput[], tx: Client) {
        await tx.employeePayrollEntry.createMany({ data, skipDuplicates: true });
    }

    async findEntry(companyId: string, employeeId: string, payrollId: string, tx: Client) {
        return await tx.employeePayrollEntry.findFirst({
            where: { companyId, employeeId, payrollId },
            select: { id: true, currency: true, hourlyRate: true },
        });
    }

    async createEntry(data: Prisma.EmployeePayrollEntryCreateManyInput, tx: Client) {
        return await tx.employeePayrollEntry.create({
            data,
            select: { id: true, currency: true, hourlyRate: true },
        });
    }

    // Includes inactive versions: an approved entry keeps the multiplier it was logged with.
    // The name is the company type's current one; payroll stores it as a snapshot.
    async getTimeType(companyId: string, typeId: string, tx: Client) {
        const type = await tx.projectTimeType.findFirst({
            where: { id: typeId, companyId },
            select: { multiplier: true, timeType: { select: { name: true } } },
        });

        return type ? { name: type.timeType.name, multiplier: type.multiplier } : null;
    }

    async isTimeCounted(timeEntryId: string, tx: Client) {
        const counted = await tx.payrollEntryTime.findUnique({
            where: { timeEntryId },
            select: { timeEntryId: true },
        });

        return counted !== null;
    }

    async createTime(data: Prisma.PayrollEntryTimeCreateManyInput, tx: Client) {
        await tx.payrollEntryTime.create({ data });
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

    async updateLeaveAmount(
        key: { leaveRequestId: string; leaveDate: Date },
        amount: Prisma.Decimal,
        tx: Client,
    ) {
        await tx.payrollEntryLeave.update({
            where: { leaveRequestId_leaveDate: key },
            data: { amount },
        });
    }

    async updateTimeAmount(timeEntryId: string, amount: Prisma.Decimal, tx: Client) {
        await tx.payrollEntryTime.update({ where: { timeEntryId }, data: { amount } });
    }

    async listApprovedTime(companyId: string, from: Date, to: Date, tx: Client) {
        return await tx.employeeTimeEntry.findMany({
            // Only entries not counted in any payroll entry yet.
            where: {
                companyId,
                status: "APPROVED",
                workDate: workDatesStartingIn(from, to),
                payrollTime: null,
            },
            select: { id: true, employeeId: true, typeId: true, workDate: true, minutes: true },
            orderBy: { workDate: "asc" },
        });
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
        companyId: string,
        adjustmentId: string,
        payrollEntryId: string,
        tx: Client,
    ) {
        await tx.payrollEntryAdjustment.create({
            data: { companyId, adjustmentId, payrollEntryId },
        });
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
            timeAmounts: [...times, ...leaves].map((counted) => counted.amount),
            adjustments: links.map((link) => link.adjustment),
        };
    }

    async updateTotal(id: string, totalAmount: Prisma.Decimal, tx: Client) {
        await tx.employeePayrollEntry.update({ where: { id }, data: { totalAmount } });
    }

    async listEntriesWithTimes(companyId: string, payrollId: string, tx: Client) {
        return await tx.employeePayrollEntry.findMany({
            where: { companyId, payrollId },
            select: {
                id: true,
                employeeId: true,
                times: { select: { timeEntryId: true, minutes: true, multiplier: true } },
                leaves: { select: countedLeaveSelect },
            },
        });
    }

    async updateEntryRate(
        id: string,
        data: { hourlyRate: Prisma.Decimal; currency?: Currency },
        tx: Client,
    ) {
        await tx.employeePayrollEntry.update({ where: { id }, data });
    }

    // Current and future periods whose money is not committed yet: approved or paid payments
    // freeze the entry, so a salary change then only reaches the next payroll.
    async listOpenEntriesForEmployee(companyId: string, employeeId: string, now: Date, tx: Client) {
        return await tx.employeePayrollEntry.findMany({
            where: {
                companyId,
                employeeId,
                payroll: { isActive: true, status: "OPEN", periodEnd: { gt: now } },
                payments: { none: { status: { in: ["APPROVED", "PAID"] } } },
            },
            select: {
                id: true,
                currency: true,
                payroll: { select: { workingHours: true } },
                times: { select: { timeEntryId: true, minutes: true, multiplier: true } },
                leaves: { select: countedLeaveSelect },
                _count: { select: { adjustments: true } },
            },
        });
    }

    async hasLinkedData(companyId: string, payrollId: string, tx: Client) {
        const entry = await tx.employeePayrollEntry.findFirst({
            where: {
                companyId,
                payrollId,
                OR: [
                    { times: { some: {} } },
                    { leaves: { some: {} } },
                    { adjustments: { some: {} } },
                    { payments: { some: {} } },
                ],
            },
            select: { id: true },
        });

        return entry !== null;
    }

    async hasNonRejectedPayments(companyId: string, payrollId: string, tx: Client) {
        const payment = await tx.employeePayment.findFirst({
            where: {
                companyId,
                status: { not: "REJECTED" },
                payrollEntry: { payrollId },
            },
            select: { id: true },
        });

        return payment !== null;
    }

    async hasPendingTime(companyId: string, from: Date, to: Date, tx: Client) {
        const entry = await tx.employeeTimeEntry.findFirst({
            where: { companyId, status: "PENDING", workDate: workDatesStartingIn(from, to) },
            select: { id: true },
        });

        return entry !== null;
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

    async deleteEntries(companyId: string, payrollId: string, tx: Client) {
        await tx.employeePayrollEntry.deleteMany({ where: { companyId, payrollId } });
    }
}

export const payrollEntryRepository = new PayrollEntryRepository();
