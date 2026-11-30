import prisma from "#config/prisma.config.js";

import type { Prisma, PrismaClient } from "@prisma/client";

export class PayrollSettingsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async get(companyId: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.companyPayrollSettings.findUnique({
            where: { companyId },
            select: { startDays: true, updatedAt: true },
        });
    }

    async upsert(companyId: string, startDays: number[]) {
        return await this.db.companyPayrollSettings.upsert({
            where: { companyId },
            create: { companyId, startDays },
            update: { startDays },
            select: { startDays: true, updatedAt: true },
        });
    }
}

export const payrollSettingsRepository = new PayrollSettingsRepository();
