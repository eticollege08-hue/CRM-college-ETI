import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import { PAYROLL_MESSAGES, PAYROLL_TRANSACTION_MAX_ATTEMPTS } from "./payroll.constants.js";

import type { PayrollStatus, PrismaClient } from "@prisma/client";
import type { PayrollMonth } from "#utils/payroll-month.util.js";

type Tx = Prisma.TransactionClient;

const payrollSelect = {
    id: true,
    periodStart: true,
    periodEnd: true,
    workingHours: true,
    status: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EmployeePayrollSelect;

export type PayrollRecord = Prisma.EmployeePayrollGetPayload<{ select: typeof payrollSelect }>;

type LockedPayroll = { id: string; status: PayrollStatus };

// @db.Date values go to raw SQL as plain dates, independent of the session time zone.
function sqlDate(value: Date) {
    return value.toISOString().slice(0, 10);
}

export class PayrollRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < PAYROLL_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // P2002: another transaction opened the same month first; the retry finds it.
                if (!isTransactionConflict(error) && error.code !== "P2002") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, PAYROLL_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getList(companyId: string) {
        return await this.db.employeePayroll.findMany({
            where: { companyId },
            select: payrollSelect,
            orderBy: [{ periodStart: "desc" }],
        });
    }

    async getById(companyId: string, id: string, tx: Tx | PrismaClient = this.db) {
        return await tx.employeePayroll.findFirst({
            where: { id, companyId },
            select: payrollSelect,
        });
    }

    // Shared lock on the month's payroll: anything that adds or changes rows of the month holds it,
    // so closing (which takes the exclusive lock) waits for them or they wait for it.
    async lockMonthShared(companyId: string, periodStart: Date, tx: Tx) {
        const rows = await tx.$queryRaw<LockedPayroll[]>`
            SELECT "id", "status"::text AS "status"
            FROM "employee_payroll"
            WHERE "company_id" = ${companyId} AND "period_start" = ${sqlDate(periodStart)}::date
            FOR SHARE`;

        return rows[0] ?? null;
    }

    async lockForUpdate(companyId: string, id: string, tx: Tx) {
        const rows = await tx.$queryRaw<LockedPayroll[]>`
            SELECT "id", "status"::text AS "status"
            FROM "employee_payroll"
            WHERE "company_id" = ${companyId} AND "id" = ${id}
            FOR UPDATE`;

        return rows[0] ?? null;
    }

    // One payroll per company and month (unique key); a concurrent opener loses with P2002 or a
    // serialization failure and retries.
    async create(companyId: string, month: PayrollMonth, tx: Tx) {
        return await tx.employeePayroll.create({
            data: { ...month, companyId },
            select: payrollSelect,
        });
    }

    // Conditional on the expected status, so concurrent transitions cannot overwrite each other.
    async transition(
        companyId: string,
        id: string,
        from: PayrollStatus,
        to: PayrollStatus,
        tx: Tx,
    ) {
        const { count } = await tx.employeePayroll.updateMany({
            where: { id, companyId, status: from },
            data: { status: to },
        });

        return count > 0;
    }

    // Days that still wait for a decision: pending ones, and rejected ones the employee has to
    // fix or someone has to delete.
    async hasUnreviewedDays(companyId: string, month: PayrollMonth, tx: Tx) {
        const day = await tx.employeeWorkDay.findFirst({
            where: {
                companyId,
                status: { in: ["PENDING", "REJECTED"] },
                workDate: { gte: month.periodStart, lt: month.periodEnd },
            },
            select: { id: true },
        });

        return day !== null;
    }

    // A pending paid leave request touching the month would, once approved, add money to it.
    async hasPendingPaidLeave(companyId: string, month: PayrollMonth, tx: Tx) {
        const request = await tx.employeeLeaveRequest.findFirst({
            where: {
                companyId,
                status: "PENDING",
                startDate: { lt: month.periodEnd },
                endDate: { gte: month.periodStart },
                balance: { timeType: { leavePolicy: { isPaid: true } } },
            },
            select: { id: true },
        });

        return request !== null;
    }

    // Drafts never submitted are dropped when the month closes; their entries go with them.
    async deleteDraftDays(companyId: string, month: PayrollMonth, tx: Tx) {
        const { count } = await tx.employeeWorkDay.deleteMany({
            where: {
                companyId,
                status: "DRAFT",
                workDate: { gte: month.periodStart, lt: month.periodEnd },
            },
        });

        return count;
    }

    // Rejected and cancelled payments commit no money.
    async hasCommittedPayments(companyId: string, payrollId: string, tx: Tx) {
        const payment = await tx.employeePayment.findFirst({
            where: {
                companyId,
                status: { notIn: ["REJECTED", "CANCELLED"] },
                payrollEntry: { payrollId },
            },
            select: { id: true },
        });

        return payment !== null;
    }

    async listCompanyIds() {
        const companies = await this.db.company.findMany({
            where: { deletedAt: null },
            select: { id: true },
        });

        return companies.map(({ id }) => id);
    }
}

export const payrollRepository = new PayrollRepository();
