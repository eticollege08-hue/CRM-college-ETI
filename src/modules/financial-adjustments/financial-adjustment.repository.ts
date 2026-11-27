import prisma from "#config/prisma.config.js";

import type { Prisma, PrismaClient } from "@prisma/client";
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
} satisfies Prisma.EmployeeFinancialAdjustmentSelect;

export class FinancialAdjustmentRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async getActiveList(companyId: string, query: FinancialAdjustmentListQuery) {
        return await this.db.employeeFinancialAdjustment.findMany({
            where: { companyId, isActive: true, ...query },
            select: financialAdjustmentSelect,
            orderBy: { createdAt: "desc" },
        });
    }

    async getActiveById(companyId: string, id: string) {
        return await this.db.employeeFinancialAdjustment.findFirst({
            where: { id, companyId, isActive: true },
            select: financialAdjustmentSelect,
        });
    }

    async employeeExists(companyId: string, employeeId: string) {
        const employee = await this.db.employee.findFirst({
            where: { id: employeeId, companyId, deletedAt: null },
            select: { id: true },
        });

        return employee !== null;
    }

    async create(companyId: string, data: FinancialAdjustmentCreateInput) {
        return await this.db.employeeFinancialAdjustment.create({
            data: { ...data, companyId },
            select: financialAdjustmentSelect,
        });
    }

    async deactivate(companyId: string, id: string) {
        const { count } = await this.db.employeeFinancialAdjustment.updateMany({
            where: { id, companyId, isActive: true },
            data: { isActive: false },
        });

        return count > 0;
    }
}

export const financialAdjustmentRepository = new FinancialAdjustmentRepository();
