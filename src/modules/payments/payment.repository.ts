import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import { PAYMENT_MESSAGES, PAYMENT_TRANSACTION_MAX_ATTEMPTS } from "./payment.constants.js";

import type { PaymentStatus, PrismaClient } from "@prisma/client";

const paymentSelect = {
    id: true,
    payrollEntryId: true,
    amount: true,
    status: true,
    paidAt: true,
    cancelReason: true,
    cancelledById: true,
    cancelledAt: true,
    rejectReason: true,
    rejectedById: true,
    rejectedAt: true,
    createdAt: true,
    payrollEntry: {
        select: {
            employeeId: true,
            payrollId: true,
            currency: true,
            totalAmount: true,
            employee: { select: { fullName: true, position: true } },
            payroll: { select: { periodStart: true, status: true } },
        },
    },
} satisfies Prisma.EmployeePaymentSelect;

type Client = Prisma.TransactionClient;

export type PaymentTransition = {
    status: PaymentStatus;
    paidAt?: Date;
    cancelReason?: string;
    cancelledById?: string;
    cancelledAt?: Date;
    rejectReason?: string;
    rejectedById?: string;
    rejectedAt?: Date;
};

export type PaymentListFilter = {
    payrollEntryId?: string;
    payrollId?: string;
    employeeId?: string;
    status?: PaymentStatus;
    // From salaryScopeWhere: which employees the viewer may see.
    employeeScope?: Prisma.EmployeeWhereInput;
};

function listWhere(
    companyId: string,
    { payrollEntryId, payrollId, employeeId, status, employeeScope }: PaymentListFilter,
): Prisma.EmployeePaymentWhereInput {
    return {
        companyId,
        ...(payrollEntryId ? { payrollEntryId } : {}),
        ...(status ? { status } : {}),
        payrollEntry: {
            ...(payrollId ? { payrollId } : {}),
            ...(employeeId ? { employeeId } : {}),
            ...(employeeScope ? { employee: employeeScope } : {}),
        },
    };
}

export class PaymentRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Client) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < PAYMENT_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (!isTransactionConflict(error)) throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, PAYMENT_MESSAGES.TRANSACTION_CONFLICT);
    }

    // Entries of replaced payroll versions are moved to the new one, so only active ones count.
    async getActivePayrollEntry(companyId: string, id: string, tx: Client) {
        return await tx.employeePayrollEntry.findFirst({
            where: { id, companyId },
            select: {
                id: true,
                employeeId: true,
                totalAmount: true,
                payroll: { select: { status: true } },
            },
        });
    }

    // Rejected and cancelled payments are not money owed, so they do not use up the entry total.
    // excludeId leaves out the payment being edited.
    async sumOpenPayments(
        companyId: string,
        payrollEntryId: string,
        tx: Client,
        excludeId?: string,
    ) {
        const { _sum } = await tx.employeePayment.aggregate({
            where: {
                companyId,
                payrollEntryId,
                status: { notIn: ["REJECTED", "CANCELLED"] },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            _sum: { amount: true },
        });

        return _sum.amount ?? new Prisma.Decimal(0);
    }

    async create(companyId: string, data: { payrollEntryId: string; amount: number }, tx: Client) {
        return await tx.employeePayment.create({
            data: { ...data, companyId, status: "DRAFT" },
            select: paymentSelect,
        });
    }

    async list(companyId: string, filter: PaymentListFilter, skip: number, take: number) {
        return await this.db.employeePayment.findMany({
            where: listWhere(companyId, filter),
            select: paymentSelect,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip,
            take,
        });
    }

    // Per-status counts for the same filter without its status, e.g. for queue tabs.
    async countByStatus(companyId: string, filter: Omit<PaymentListFilter, "status">) {
        const rows = await this.db.employeePayment.groupBy({
            by: ["status"],
            where: listWhere(companyId, filter),
            _count: { _all: true },
        });

        return rows.map(({ status, _count }) => ({ status, count: _count._all }));
    }

    // OWNER and HR of the company and the employee's direct managers: everyone who may review.
    async getReviewerAccountIds(companyId: string, employeeId: string, tx: Client) {
        const rows = await tx.userAccount.findMany({
            where: {
                companyId,
                isActive: true,
                OR: [
                    { roleKey: { in: ["OWNER", "HR"] } },
                    {
                        roleKey: "MANAGER",
                        employee: { subordinates: { some: { subordinateId: employeeId } } },
                    },
                ],
            },
            select: { id: true },
        });

        return rows.map(({ id }) => id);
    }

    async getEmployeeAccountIds(companyId: string, employeeId: string, tx: Client) {
        const rows = await tx.userAccount.findMany({
            where: { companyId, employeeId },
            select: { id: true },
        });

        return rows.map(({ id }) => id);
    }

    async getById(companyId: string, id: string, tx: Client = this.db) {
        return await tx.employeePayment.findFirst({
            where: { id, companyId },
            select: paymentSelect,
        });
    }

    async updateDraftAmount(companyId: string, id: string, amount: number, tx: Client) {
        const { count } = await tx.employeePayment.updateMany({
            where: { id, companyId, status: "DRAFT" },
            data: { amount },
        });

        return count > 0;
    }

    async deleteDraft(companyId: string, id: string, tx: Client) {
        const { count } = await tx.employeePayment.deleteMany({
            where: { id, companyId, status: "DRAFT" },
        });

        return count > 0;
    }

    async markPayrollPaid(companyId: string, payrollId: string, tx: Client) {
        await tx.employeePayroll.updateMany({
            where: { id: payrollId, companyId, status: "CLOSED" },
            data: { status: "PAID" },
        });
    }

    // Conditional on the expected status, so concurrent transitions cannot overwrite each other.
    async transition(
        companyId: string,
        id: string,
        from: PaymentStatus,
        data: PaymentTransition,
        tx: Client,
    ) {
        const { count } = await tx.employeePayment.updateMany({
            where: { id, companyId, status: from },
            data,
        });

        return count > 0;
    }
}

export const paymentRepository = new PaymentRepository();
