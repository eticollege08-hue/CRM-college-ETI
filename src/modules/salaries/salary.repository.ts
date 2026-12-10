import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import { SALARY_MESSAGES, SALARY_TRANSACTION_MAX_ATTEMPTS } from "./salary.constants.js";

import type { Currency, PrismaClient } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export const salarySelect = {
    id: true,
    employeeId: true,
    amount: true,
    currency: true,
    effectiveFrom: true,
    createdById: true,
    createdAt: true,
    supersededAt: true,
    supersededById: true,
} satisfies Prisma.EmployeeSalarySelect;

export type SalaryRecord = Prisma.EmployeeSalaryGetPayload<{ select: typeof salarySelect }>;

// @db.Date values go to raw SQL as plain dates, independent of the session time zone.
function sqlDate(value: Date) {
    return value.toISOString().slice(0, 10);
}

export class SalaryRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < SALARY_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // P2002: a concurrent version took the same date; the retry reports it as 409.
                if (!isTransactionConflict(error) && error.code !== "P2002") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, SALARY_MESSAGES.TRANSACTION_CONFLICT);
    }

    async findEmployee(companyId: string, employeeId: string, tx: Tx | PrismaClient = this.db) {
        return await tx.employee.findFirst({
            where: { id: employeeId, companyId, deletedAt: null },
            select: { id: true, companyId: true },
        });
    }

    // Full history, replaced versions included: newest date first, then newest row.
    async listByEmployee(companyId: string, employeeId: string) {
        return await this.db.employeeSalary.findMany({
            where: { companyId, employeeId },
            select: salarySelect,
            orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        });
    }

    async findById(companyId: string, employeeId: string, id: string, tx: Tx) {
        return await tx.employeeSalary.findFirst({
            where: { id, companyId, employeeId },
            select: salarySelect,
        });
    }

    // Active versions, oldest first.
    async listActive(companyId: string, employeeId: string, tx: Tx) {
        return await tx.employeeSalary.findMany({
            where: { companyId, employeeId, supersededAt: null },
            select: salarySelect,
            orderBy: [{ effectiveFrom: "asc" }],
        });
    }

    // Open months the change may re-rate are share-locked, so a concurrent close (FOR UPDATE)
    // waits for this transaction or makes it retry.
    async lockOpenPayrollsFrom(companyId: string, from: Date, tx: Tx) {
        await tx.$queryRaw`
            SELECT "id"
            FROM "employee_payroll"
            WHERE "company_id" = ${companyId}
              AND "status" = 'OPEN'
              AND "period_end" > ${sqlDate(from)}::date
            FOR SHARE`;
    }

    // End of the latest month that is no longer OPEN: no salary may apply before it.
    async lastClosedPeriodEnd(companyId: string, tx: Tx) {
        const { _max } = await tx.employeePayroll.aggregate({
            where: { companyId, status: { not: "OPEN" } },
            _max: { periodEnd: true },
        });

        return _max.periodEnd;
    }

    async create(
        data: {
            companyId: string;
            employeeId: string;
            amount: number;
            currency: Currency;
            effectiveFrom: Date;
            createdById: string;
        },
        tx: Tx,
    ) {
        return await tx.employeeSalary.create({ data, select: salarySelect });
    }

    // Conditional, so two concurrent replacements of the same version cannot both win.
    async supersede(companyId: string, id: string, supersededById: string, tx: Tx) {
        const { count } = await tx.employeeSalary.updateMany({
            where: { id, companyId, supersededAt: null },
            data: { supersededAt: new Date(), supersededById },
        });

        return count === 1;
    }
}

export const salaryRepository = new SalaryRepository();
