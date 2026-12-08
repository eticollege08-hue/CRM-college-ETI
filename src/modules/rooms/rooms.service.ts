import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { PREDEFINED_ROOM_TAGS, ROOM_MESSAGES } from "./rooms.constants.js";
import { roomsRepository } from "./rooms.repository.js";

import type { RoomsRepository } from "./rooms.repository.js";
import type {
    RoomCreateInput,
    RoomListQuery,
    RoomRecordWrite,
    RoomTagCatalog,
    RoomUpdateInput,
} from "./rooms.types.js";

const PREDEFINED_BY_LOWER = new Map<string, string>(
    PREDEFINED_ROOM_TAGS.map((tag) => [tag.toLowerCase(), tag]),
);

function normalizeDescription(value: string | null | undefined): string | null {
    if (!value) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export class RoomsService {
    constructor(
        private readonly repository: RoomsRepository = roomsRepository,
        private readonly now: () => Date = () => new Date(),
    ) {}

    async getAll(companyId: string, filters: Partial<RoomListQuery> = {}) {
        return await this.repository.getAll(companyId, filters);
    }

    async getTagCatalog(
        companyId: string,
        tx?: Prisma.TransactionClient,
    ): Promise<RoomTagCatalog> {
        const custom = await this.repository.getCustomTags(companyId, tx);
        const predefinedSet = new Set<string>(PREDEFINED_ROOM_TAGS);
        const uniqueCustom = custom.filter((tag) => !predefinedSet.has(tag));
        return {
            predefined: PREDEFINED_ROOM_TAGS,
            custom: uniqueCustom,
            all: [...PREDEFINED_ROOM_TAGS, ...uniqueCustom],
        };
    }

    async getById(id: string, companyId: string, tx?: Prisma.TransactionClient) {
        const room = await this.repository.getById(id, companyId, tx);
        if (!room) throw new ApiError(HttpStatus.NOT_FOUND, ROOM_MESSAGES.NOT_FOUND);
        return room;
    }

    async create(input: RoomCreateInput, companyId: string) {
        try {
            return await this.repository.transaction(async (tx) => {
                const { tags, newCustomTags } = await this.resolveTags(
                    input.tags,
                    companyId,
                    tx,
                );
                await this.repository.saveCustomTags(companyId, newCustomTags, tx);
                const data: RoomRecordWrite = {
                    name: input.name.trim(),
                    description: normalizeDescription(input.description),
                    capacity: input.capacity,
                    tags,
                };
                return await this.repository.create(companyId, data, tx);
            });
        } catch (error: unknown) {
            this.handlePrismaConflict(error);
            throw error;
        }
    }

    async update(id: string, input: RoomUpdateInput, companyId: string) {
        try {
            return await this.repository.transaction(async (tx) => {
                const existing = await this.getById(id, companyId, tx);
                const { tags, newCustomTags } =
                    input.tags !== undefined
                        ? await this.resolveTags(input.tags, companyId, tx)
                        : { tags: existing.tags, newCustomTags: [] };
                await this.repository.saveCustomTags(companyId, newCustomTags, tx);
                const data: RoomRecordWrite = {
                    name: input.name !== undefined ? input.name.trim() : existing.name,
                    description:
                        input.description !== undefined
                            ? normalizeDescription(input.description)
                            : existing.description,
                    capacity: input.capacity ?? existing.capacity,
                    tags,
                };
                return await this.repository.update(id, companyId, data, tx);
            });
        } catch (error: unknown) {
            this.handlePrismaConflict(error);
            throw error;
        }
    }

    async delete(id: string, companyId: string, confirm = false) {
        await this.repository.transaction(async (tx) => {
            await this.getById(id, companyId, tx);
            const futureBookingsCount = await this.repository.countFutureBookings(
                id,
                companyId,
                this.now(),
                tx,
            );
            if (futureBookingsCount > 0 && !confirm) {
                throw new ApiError(
                    HttpStatus.CONFLICT,
                    ROOM_MESSAGES.FUTURE_BOOKINGS_CONFIRM,
                    [{ field: "futureBookingsCount", message: String(futureBookingsCount) }],
                );
            }
            await this.repository.unlinkRoomFromEvents(id, companyId, tx);
            await this.repository.delete(id, companyId, tx);
        });
    }

    private async resolveTags(
        rawTags: string[],
        companyId: string,
        tx: Prisma.TransactionClient,
    ) {
        const existingCustom = await this.repository.getCustomTags(companyId, tx);
        const customByLower = new Map<string, string>(
            existingCustom.map((tag) => [tag.toLowerCase(), tag]),
        );

        const seenLower = new Set<string>();
        const tags: string[] = [];
        const newCustomTags: string[] = [];

        for (const raw of rawTags) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            const lower = trimmed.toLowerCase();
            if (seenLower.has(lower)) continue;
            seenLower.add(lower);

            const predefined = PREDEFINED_BY_LOWER.get(lower);
            if (predefined) {
                tags.push(predefined);
                continue;
            }
            const existing = customByLower.get(lower);
            if (existing) {
                tags.push(existing);
                continue;
            }
            tags.push(trimmed);
            newCustomTags.push(trimmed);
            customByLower.set(lower, trimmed);
        }

        return { tags, newCustomTags };
    }

    private handlePrismaConflict(error: unknown) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new ApiError(HttpStatus.CONFLICT, ROOM_MESSAGES.NAME_EXISTS, [
                { field: "name", message: ROOM_MESSAGES.NAME_EXISTS },
            ]);
        }
    }
}

export const roomsService = new RoomsService();
