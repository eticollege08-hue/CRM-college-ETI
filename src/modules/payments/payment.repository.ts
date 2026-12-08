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
    createdAt: true,
    payrollEntry: { select: { employeeId: true, payrollId: true, currency: true } },
} satisfies Prisma.EmployeePaymentSelect;

type Client = Prisma.TransactionClient;

export type PaymentTransition = {
    status: PaymentStatus;
    paidAt?: Date;
    cancelReason?: string;
    cancelledById?: string;
    cancelledAt?: Date;
};

export type PaymentListFilter = {
    payrollEntryId?: string;
    employeeId?: string;
    status?: PaymentStatus;
    // From salaryScopeWhere: which employees the viewer may see.
    employeeScope?: Prisma.EmployeeWhereInput;
};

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
            select: { id: true, totalAmount: true, payroll: { select: { status: true } } },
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
        const { payrollEntryId, employeeId, status, employeeScope } = filter;

        return await this.db.employeePayment.findMany({
            where: {
                companyId,
                ...(payrollEntryId ? { payrollEntryId } : {}),
                ...(status ? { status } : {}),
                payrollEntry: {
                    ...(employeeId ? { employeeId } : {}),
                    ...(employeeScope ? { employee: employeeScope } : {}),
                },
            },
            select: paymentSelect,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip,
            take,
        });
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
