import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";

import type { PrismaClient } from "@prisma/client";

// Key behind the unique index (names are unique per company without regard to case); every write
// of a type name, here and in project types, must use the same normalisation.
export function toNameKey(name: string) {
    return name.toLowerCase();
}

const timeTypeSelect = {
    id: true,
    name: true,
    multiplier: true,
    createdAt: true,
} satisfies Prisma.EmployeeTimeTypeSelect;

// The only unique key besides id is the case-insensitive name.
function rethrowNameTaken(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
    }
    throw error;
}

export class TimeTypeRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async getList(companyId: string) {
        return await this.db.employeeTimeType.findMany({
            where: { companyId },
            select: timeTypeSelect,
            orderBy: [{ name: "asc" }, { id: "asc" }],
        });
    }

    async getById(companyId: string, id: string) {
        return await this.db.employeeTimeType.findFirst({
            where: { id, companyId },
            select: timeTypeSelect,
        });
    }

    async findByName(companyId: string, name: string) {
        return await this.db.employeeTimeType.findFirst({
            where: { companyId, nameKey: toNameKey(name) },
            select: { id: true },
        });
    }

    async create(companyId: string, data: { name: string; multiplier: number }) {
        try {
            return await this.db.employeeTimeType.create({
                data: { ...data, companyId, nameKey: toNameKey(data.name) },
                select: timeTypeSelect,
            });
        } catch (error: unknown) {
            return rethrowNameTaken(error);
        }
    }

    async update(companyId: string, id: string, data: { name?: string; multiplier?: number }) {
        try {
            return await this.db.employeeTimeType.update({
                where: { id, companyId },
                data: {
                    ...data,
                    ...(data.name === undefined ? {} : { nameKey: toNameKey(data.name) }),
                },
                select: timeTypeSelect,
            });
        } catch (error: unknown) {
            return rethrowNameTaken(error);
        }
    }

    async delete(companyId: string, id: string) {
        await this.db.employeeTimeType.delete({ where: { id, companyId } });
    }
}

export const timeTypeRepository = new TimeTypeRepository();
