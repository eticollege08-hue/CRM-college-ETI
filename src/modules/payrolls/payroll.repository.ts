import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    PAYROLL_MESSAGES,
    PAYROLL_OVERLAP_CONSTRAINT,
    PAYROLL_TRANSACTION_MAX_ATTEMPTS,
} from "./payroll.constants.js";

import type { PrismaClient } from "@prisma/client";
import type { PayrollCreateInput } from "./payroll.types.js";

const payrollSelect = {
    id: true,
    periodStart: true,
    periodEnd: true,
    workingHours: true,
    createdAt: true,
} satisfies Prisma.EmployeePayrollSelect;

// Prisma has no error code for exclusion constraints; the database message names the constraint.
export function isPayrollOverlapViolation(error: unknown) {
    return error instanceof Error && error.message.includes(PAYROLL_OVERLAP_CONSTRAINT);
}

export class PayrollRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < PAYROLL_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (isPayrollOverlapViolation(error)) {
                    throw new ApiError(HttpStatus.CONFLICT, PAYROLL_MESSAGES.OVERLAP);
                }
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, PAYROLL_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getActiveList(companyId: string) {
        return await this.db.employeePayroll.findMany({
            where: { companyId, isActive: true },
            select: payrollSelect,
            orderBy: [{ periodStart: "desc" }, { id: "asc" }],
        });
    }

    async getActiveById(companyId: string, id: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.employeePayroll.findFirst({
            where: { id, companyId, isActive: true },
            select: payrollSelect,
        });
    }

    // Half-open periods: a payroll ending when another starts does not overlap it.
    async findActiveOverlap(
        companyId: string,
        { periodStart, periodEnd }: PayrollCreateInput,
        excludeId: string | null,
        tx: Prisma.TransactionClient = this.db,
    ) {
        return await tx.employeePayroll.findFirst({
            where: {
                companyId,
                isActive: true,
                periodStart: { lt: periodEnd },
                periodEnd: { gt: periodStart },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            select: { id: true },
        });
    }

    // Outside a transaction the exclusion constraint is the only guard against a concurrent
    // overlapping insert, so its violation is mapped here as well.
    async create(
        companyId: string,
        data: PayrollCreateInput & { workingHours: number },
        tx: Prisma.TransactionClient = this.db,
    ) {
        try {
            return await tx.employeePayroll.create({
                data: { ...data, companyId },
                select: payrollSelect,
            });
        } catch (error: unknown) {
            if (isPayrollOverlapViolation(error)) {
                throw new ApiError(HttpStatus.CONFLICT, PAYROLL_MESSAGES.OVERLAP);
            }
            throw error;
        }
    }

    // Conditional on isActive so two concurrent updates cannot both version the same row.
    async deactivate(companyId: string, id: string, tx: Prisma.TransactionClient) {
        const { count } = await tx.employeePayroll.updateMany({
            where: { id, companyId, isActive: true },
            data: { isActive: false },
        });

        return count > 0;
    }

    // Lines, adjustments and payments hang off the entries, so moving entries moves everything.
    async moveEntries(
        companyId: string,
        fromPayrollId: string,
        toPayrollId: string,
        tx: Prisma.TransactionClient,
    ) {
        await tx.employeePayrollEntry.updateMany({
            where: { companyId, payrollId: fromPayrollId },
            data: { payrollId: toPayrollId },
        });
    }
}

export const payrollRepository = new PayrollRepository();
