import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";

import type { PrismaClient } from "@prisma/client";

// Key behind the unique index: names are unique per company without regard to case.
export function toNameKey(name: string) {
    return name.toLowerCase();
}

export const timeTypeSelect = {
    id: true,
    type: true,
    name: true,
    codeName: true,
    isActive: true,
    createdAt: true,
    updatedAt: true,
    workPolicy: { select: { defaultMultiplier: true } },
    leavePolicy: {
        select: {
            hasBalance: true,
            initialGrant: true,
            accrualAmount: true,
            accrualInterval: true,
            accrualUnit: true,
            allowNegativeBalance: true,
            isPaid: true,
            payMultiplier: true,
            yearlyLimit: true,
            updatedAt: true,
        },
    },
} satisfies Prisma.TimeTypeSelect;

export class TimeTypeRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async getList(companyId: string) {
        return await this.db.timeType.findMany({
            where: { companyId },
            select: timeTypeSelect,
            orderBy: [{ type: "asc" }, { name: "asc" }, { id: "asc" }],
        });
    }

    async getById(companyId: string, id: string, db: Prisma.TransactionClient = this.db) {
        return await db.timeType.findFirst({
            where: { id, companyId },
            select: timeTypeSelect,
        });
    }

    async findByName(companyId: string, name: string) {
        return await this.db.timeType.findFirst({
            where: { companyId, nameKey: toNameKey(name) },
            select: { id: true },
        });
    }

    // The type and its WORK policy change together.
    async update(
        companyId: string,
        id: string,
        data: { name?: string; isActive?: boolean; defaultMultiplier?: number },
        db: Prisma.TransactionClient = this.db,
    ) {
        const { defaultMultiplier, ...fields } = data;
        try {
            return await db.timeType.update({
                where: { id, companyId },
                data: {
                    ...fields,
                    ...(fields.name === undefined ? {} : { nameKey: toNameKey(fields.name) }),
                    ...(defaultMultiplier === undefined
                        ? {}
                        : { workPolicy: { update: { defaultMultiplier } } }),
                },
                select: timeTypeSelect,
            });
        } catch (error: unknown) {
            // The only unique key that an update can hit is the case-insensitive name.
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
            }
            throw error;
        }
    }

    // Only future accruals read the policy, so changing it in place rewrites no history.
    async updateLeavePolicy(
        companyId: string,
        timeTypeId: string,
        data: Prisma.LeavePolicyUpdateInput,
        tx: Prisma.TransactionClient,
    ) {
        await tx.leavePolicy.update({ where: { timeTypeId, companyId }, data });

        return await this.getById(companyId, timeTypeId, tx);
    }
}

export const timeTypeRepository = new TimeTypeRepository();
