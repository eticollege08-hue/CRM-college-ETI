import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES, TIME_TYPE_TRANSACTION_MAX_ATTEMPTS } from "./time-type.constants.js";

import type { PrismaClient } from "@prisma/client";

// Key behind the unique index; the same normalisation must be used everywhere active rows are written.
export function toActiveName(name: string) {
    return name.toLowerCase();
}

const timeTypeSelect = {
    id: true,
    name: true,
    multiplier: true,
    createdAt: true,
} satisfies Prisma.EmployeeTimeTypeSelect;

export class TimeTypeRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < TIME_TYPE_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // The only unique key besides id is the active name.
                if (error.code === "P2002") {
                    throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
                }
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getActiveList(companyId: string) {
        return await this.db.employeeTimeType.findMany({
            where: { companyId, isActive: true },
            select: timeTypeSelect,
            orderBy: { name: "asc" },
        });
    }

    async getById(companyId: string, id: string) {
        return await this.db.employeeTimeType.findFirst({
            where: { id, companyId },
            select: { ...timeTypeSelect, isActive: true },
        });
    }

    async getActiveById(companyId: string, id: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.employeeTimeType.findFirst({
            where: { id, companyId, isActive: true },
            select: timeTypeSelect,
        });
    }

    async findActiveByName(companyId: string, name: string, tx: Prisma.TransactionClient) {
        return await tx.employeeTimeType.findFirst({
            where: { companyId, activeName: toActiveName(name) },
            select: { id: true },
        });
    }

    async create(
        companyId: string,
        data: { name: string; multiplier: number },
        tx: Prisma.TransactionClient,
    ) {
        return await tx.employeeTimeType.create({
            data: { ...data, companyId, activeName: toActiveName(data.name) },
            select: timeTypeSelect,
        });
    }

    async rename(companyId: string, id: string, name: string, tx: Prisma.TransactionClient) {
        return await tx.employeeTimeType.update({
            where: { id, companyId },
            data: { name, activeName: toActiveName(name) },
            select: timeTypeSelect,
        });
    }

    async deactivate(companyId: string, id: string, tx: Prisma.TransactionClient) {
        await tx.employeeTimeType.update({
            where: { id, companyId },
            data: { isActive: false, activeName: null },
        });
    }
}

export const timeTypeRepository = new TimeTypeRepository();
