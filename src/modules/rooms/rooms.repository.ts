import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { ROOM_MESSAGES, ROOM_TRANSACTION_MAX_ATTEMPTS } from "./rooms.constants.js";

import type { PrismaClient } from "@prisma/client";
import type { RoomListQuery, RoomRecordWrite } from "./rooms.types.js";

export class RoomsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < ROOM_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (
                    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
                    error.code !== "P2034"
                ) {
                    throw error;
                }
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, ROOM_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getAll(companyId: string, filters: Partial<RoomListQuery> = {}) {
        const minCapacity = filters.minCapacity;
        const tags = filters.tags ?? [];
        return await this.db.room.findMany({
            where: {
                companyId,
                ...(minCapacity !== undefined ? { capacity: { gte: minCapacity } } : {}),
                ...(tags.length > 0 ? { tags: { hasEvery: tags } } : {}),
            },
            orderBy: [{ name: "asc" }, { id: "asc" }],
        });
    }

    async getById(id: string, companyId: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.room.findUnique({ where: { id, companyId } });
    }

    async getCustomTags(companyId: string, tx: Prisma.TransactionClient = this.db) {
        const rows = await tx.roomTag.findMany({
            where: { companyId },
            orderBy: { name: "asc" },
            select: { name: true },
        });
        return rows.map((row) => row.name);
    }

    async saveCustomTags(companyId: string, names: string[], tx: Prisma.TransactionClient) {
        if (names.length === 0) return;
        await tx.roomTag.createMany({
            data: names.map((name) => ({ companyId, name })),
            skipDuplicates: true,
        });
    }

    async create(companyId: string, data: RoomRecordWrite, tx: Prisma.TransactionClient) {
        return await tx.room.create({
            data: { companyId, ...data },
        });
    }

    async update(
        id: string,
        companyId: string,
        data: RoomRecordWrite,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.room.update({
            where: { id, companyId },
            data,
        });
    }

    async countFutureBookings(
        roomId: string,
        companyId: string,
        now: Date,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.event.count({
            where: { roomId, companyId, endsAt: { gt: now } },
        });
    }

    async unlinkRoomFromEvents(roomId: string, companyId: string, tx: Prisma.TransactionClient) {
        await tx.event.updateMany({
            where: { roomId, companyId },
            data: { roomId: null },
        });
    }

    async delete(id: string, companyId: string, tx: Prisma.TransactionClient) {
        await tx.room.delete({ where: { id, companyId } });
    }
}

export const roomsRepository = new RoomsRepository();
