import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PREDEFINED_ROOM_TAGS } from "../../src/modules/rooms/rooms.constants.js";
import { RoomsService } from "../../src/modules/rooms/rooms.service.js";

import type { RoomsRepository } from "../../src/modules/rooms/rooms.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const roomId = "550e8400-e29b-41d4-a716-446655440011";

describe("RoomsService", () => {
    const tx = {} as Prisma.TransactionClient;
    const repository = {
        transaction: vi.fn(async <T>(op: (client: Prisma.TransactionClient) => Promise<T>) =>
            op(tx),
        ),
        getAll: vi.fn(),
        getById: vi.fn(),
        getCustomTags: vi.fn(),
        saveCustomTags: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        countFutureBookings: vi.fn(),
        unlinkRoomFromEvents: vi.fn(),
        delete: vi.fn(),
    };

    const now = new Date("2026-12-08T12:00:00Z");
    const service = new RoomsService(repository as unknown as RoomsRepository, () => now);

    beforeEach(() => {
        vi.clearAllMocks();
        repository.getCustomTags.mockResolvedValue([]);
        repository.countFutureBookings.mockResolvedValue(0);
        repository.getById.mockResolvedValue({
            id: roomId,
            companyId,
            name: "Orion",
            description: null,
            capacity: 8,
            tags: ["Projector"],
            createdAt: now,
            updatedAt: now,
        });
    });

    it("includes all 16 predefined tags in the catalog alongside company custom tags", async () => {
        expect(PREDEFINED_ROOM_TAGS).toHaveLength(16);
        expect(PREDEFINED_ROOM_TAGS).toContain("Projector");
        expect(PREDEFINED_ROOM_TAGS).toContain("Soundproof");
        expect(PREDEFINED_ROOM_TAGS).toContain("Interactive board");

        repository.getCustomTags.mockResolvedValue(["Studio mic", "Projector"]);
        const catalog = await service.getTagCatalog(companyId);
        expect(catalog.predefined).toEqual(PREDEFINED_ROOM_TAGS);
        expect(catalog.custom).toEqual(["Studio mic"]);
        expect(catalog.all).toContain("Studio mic");
    });

    it("canonicalizes predefined/existing tags and saves new custom tags for the company", async () => {
        repository.getCustomTags.mockResolvedValue(["Podcast mic"]);
        repository.create.mockImplementation(async (_cid, data) => ({
            id: roomId,
            companyId,
            ...data,
            createdAt: now,
            updatedAt: now,
        }));

        const created = await service.create(
            {
                name: "Room 101",
                description: "  ",
                capacity: 6,
                tags: ["projector", "podcast mic", "Acoustic panels", "PROJECTOR"],
            },
            companyId,
        );

        expect(repository.saveCustomTags).toHaveBeenCalledWith(companyId, ["Acoustic panels"], tx);
        expect(created.description).toBeNull();
        expect(created.tags).toEqual(["Projector", "Podcast mic", "Acoustic panels"]);
    });

    it("maps duplicate room name in the same company to 409 Conflict", async () => {
        repository.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("Unique", {
                code: "P2002",
                clientVersion: "5.22.0",
            }),
        );

        await expect(
            service.create({ name: "Orion", capacity: 4, tags: [] }, companyId),
        ).rejects.toMatchObject({
            status: 409,
            details: [{ field: "name" }],
        });
    });

    it("requires confirmation when deleting a room with future bookings", async () => {
        repository.countFutureBookings.mockResolvedValue(2);

        await expect(service.delete(roomId, companyId, false)).rejects.toMatchObject({
            status: 409,
            details: [{ field: "futureBookingsCount", message: "2" }],
        });
        expect(repository.delete).not.toHaveBeenCalled();

        await service.delete(roomId, companyId, true);
        expect(repository.unlinkRoomFromEvents).toHaveBeenCalledWith(roomId, companyId, tx);
        expect(repository.delete).toHaveBeenCalledWith(roomId, companyId, tx);
    });

    it("throws 404 when room does not exist in company", async () => {
        repository.getById.mockResolvedValue(null);
        await expect(service.getById(roomId, companyId)).rejects.toMatchObject({ status: 404 });
    });
});
