import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    FINANCIAL_ADJUSTMENT_MESSAGES,
    FINANCIAL_ADJUSTMENT_TRANSACTION_MAX_ATTEMPTS,
} from "./financial-adjustment.constants.js";

import type { PrismaClient } from "@prisma/client";
import type {
    FinancialAdjustmentCreateInput,
    FinancialAdjustmentListQuery,
} from "./financial-adjustment.types.js";

const financialAdjustmentSelect = {
    id: true,
    employeeId: true,
    type: true,
    amount: true,
    currency: true,
    reason: true,
    description: true,
    createdAt: true,
    payrollEntryAdjustments: {
        select: { payrollEntry: { select: { payrollId: true } } },
    },
} satisfies Prisma.EmployeeFinancialAdjustmentSelect;

export class FinancialAdjustmentRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < FINANCIAL_ADJUSTMENT_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, FINANCIAL_ADJUSTMENT_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getActiveList(companyId: string, query: FinancialAdjustmentListQuery) {
        return await this.db.employeeFinancialAdjustment.findMany({
            where: { companyId, isActive: true, ...query },
            select: financialAdjustmentSelect,
            orderBy: { createdAt: "desc" },
        });
    }

    async getActiveById(companyId: string, id: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.employeeFinancialAdjustment.findFirst({
            where: { id, companyId, isActive: true },
            select: financialAdjustmentSelect,
        });
    }

    async employeeExists(companyId: string, employeeId: string, tx: Prisma.TransactionClient) {
        const employee = await tx.employee.findFirst({
            where: { id: employeeId, companyId, deletedAt: null },
            select: { id: true },
        });

        return employee !== null;
    }

    async create(
        companyId: string,
        data: FinancialAdjustmentCreateInput,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.employeeFinancialAdjustment.create({
            data: { ...data, companyId },
            select: { id: true, employeeId: true, currency: true, createdAt: true },
        });
    }

    // updateMany keeps the tenant and isActive filters in one statement; false means not found.
    async deactivate(companyId: string, id: string, tx: Prisma.TransactionClient) {
        const { count } = await tx.employeeFinancialAdjustment.updateMany({
            where: { id, companyId, isActive: true },
            data: { isActive: false },
        });

        return count > 0;
    }
}

export const financialAdjustmentRepository = new FinancialAdjustmentRepository();
