import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { PAYMENT_MESSAGES, PAYMENT_TRANSACTION_MAX_ATTEMPTS } from "./payment.constants.js";

import type { PaymentStatus, PrismaClient } from "@prisma/client";

const paymentSelect = {
    id: true,
    payrollEntryId: true,
    amount: true,
    status: true,
    paidAt: true,
    createdAt: true,
    payrollEntry: { select: { employeeId: true, payrollId: true, currency: true } },
} satisfies Prisma.EmployeePaymentSelect;

type Client = Prisma.TransactionClient;

export type PaymentListFilter = {
    payrollEntryId?: string;
    employeeId?: string;
    status?: PaymentStatus;
    // Set for a MANAGER: only payments of their direct subordinates.
    managerEmployeeId?: string;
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
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, PAYMENT_MESSAGES.TRANSACTION_CONFLICT);
    }

    // Entries of replaced payroll versions are moved to the new one, so only active ones count.
    async getActivePayrollEntry(companyId: string, id: string, tx: Client) {
        return await tx.employeePayrollEntry.findFirst({
            where: { id, companyId, payroll: { isActive: true } },
            select: { id: true, totalAmount: true },
        });
    }

    // Rejected payments are not money owed, so they do not use up the entry total.
    async sumOpenPayments(companyId: string, payrollEntryId: string, tx: Client) {
        const { _sum } = await tx.employeePayment.aggregate({
            where: { companyId, payrollEntryId, status: { not: "REJECTED" } },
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
        const { payrollEntryId, employeeId, status, managerEmployeeId } = filter;

        return await this.db.employeePayment.findMany({
            where: {
                companyId,
                ...(payrollEntryId ? { payrollEntryId } : {}),
                ...(status ? { status } : {}),
                payrollEntry: {
                    ...(employeeId ? { employeeId } : {}),
                    // Same rule as hierarchyService.isManager: a direct Hierarchy row.
                    ...(managerEmployeeId
                        ? { employee: { managers: { some: { employeeId: managerEmployeeId } } } }
                        : {}),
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

    // Conditional on the expected status, so concurrent transitions cannot overwrite each other.
    async transition(
        companyId: string,
        id: string,
        from: PaymentStatus,
        data: { status: PaymentStatus; paidAt?: Date },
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
