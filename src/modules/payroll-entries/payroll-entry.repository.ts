import prisma from "#config/prisma.config.js";

import type { Currency, Prisma, PrismaClient } from "@prisma/client";

const lineSelect = {
    id: true,
    timeTypeId: true,
    typeName: true,
    hours: true,
    multiplier: true,
    hourlyRate: true,
    amount: true,
    // The approved time entries this line is made of.
    timeEntries: {
        select: {
            hours: true,
            timeEntry: { select: { id: true, title: true, startedAt: true, endedAt: true } },
        },
        orderBy: { timeEntry: { startedAt: "asc" } },
    },
} satisfies Prisma.PayrollEntryLineSelect;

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
    lines: { select: lineSelect, orderBy: { typeName: "asc" } },
    adjustments: {
        select: {
            adjustment: {
                select: { id: true, type: true, amount: true, currency: true, reason: true },
            },
        },
    },
} satisfies Prisma.EmployeePayrollEntrySelect;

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
    async getTimeType(companyId: string, typeId: string, tx: Client) {
        return await tx.employeeTimeType.findFirst({
            where: { id: typeId, companyId },
            select: { name: true, multiplier: true },
        });
    }

    async findLine(payrollEntryId: string, timeTypeId: string, tx: Client) {
        return await tx.payrollEntryLine.findUnique({
            where: { payrollEntryId_timeTypeId: { payrollEntryId, timeTypeId } },
            select: { id: true, hours: true },
        });
    }

    async createLine(data: Prisma.PayrollEntryLineCreateManyInput, tx: Client) {
        return await tx.payrollEntryLine.create({ data, select: { id: true } });
    }

    async findTimeLink(timeEntryId: string, tx: Client) {
        return await tx.payrollEntryLineTime.findUnique({
            where: { timeEntryId },
            select: { lineId: true },
        });
    }

    async createTimeLink(data: Prisma.PayrollEntryLineTimeCreateManyInput, tx: Client) {
        await tx.payrollEntryLineTime.create({ data });
    }

    async updateLine(
        id: string,
        data: { hours: Prisma.Decimal; amount: Prisma.Decimal },
        tx: Client,
    ) {
        await tx.payrollEntryLine.update({ where: { id }, data });
    }

    async listApprovedTime(companyId: string, from: Date, to: Date, tx: Client) {
        return await tx.employeeTimeEntry.findMany({
            // Only entries not counted in any payroll line yet.
            where: {
                companyId,
                status: "APPROVED",
                startedAt: { gte: from, lt: to },
                payrollLine: null,
            },
            select: { id: true, employeeId: true, typeId: true, startedAt: true, endedAt: true },
            orderBy: { startedAt: "asc" },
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
        const [lines, links] = await Promise.all([
            tx.payrollEntryLine.findMany({
                where: { companyId, payrollEntryId },
                select: { amount: true },
            }),
            tx.payrollEntryAdjustment.findMany({
                where: { companyId, payrollEntryId, adjustment: { isActive: true } },
                select: { adjustment: { select: { type: true, amount: true } } },
            }),
        ]);

        return {
            lineAmounts: lines.map((line) => line.amount),
            adjustments: links.map((link) => link.adjustment),
        };
    }

    async updateTotal(id: string, totalAmount: Prisma.Decimal, tx: Client) {
        await tx.employeePayrollEntry.update({ where: { id }, data: { totalAmount } });
    }

    async listEntriesWithLines(companyId: string, payrollId: string, tx: Client) {
        return await tx.employeePayrollEntry.findMany({
            where: { companyId, payrollId },
            select: {
                id: true,
                employeeId: true,
                lines: { select: { id: true, hours: true, multiplier: true } },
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
                lines: { select: { id: true, hours: true, multiplier: true } },
                _count: { select: { adjustments: true } },
            },
        });
    }

    async updateLineRate(
        id: string,
        data: { hourlyRate: Prisma.Decimal; amount: Prisma.Decimal },
        tx: Client,
    ) {
        await tx.payrollEntryLine.update({ where: { id }, data });
    }

    async hasLinkedData(companyId: string, payrollId: string, tx: Client) {
        const entry = await tx.employeePayrollEntry.findFirst({
            where: {
                companyId,
                payrollId,
                OR: [
                    { lines: { some: {} } },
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
            where: { companyId, status: "PENDING", startedAt: { gte: from, lt: to } },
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
