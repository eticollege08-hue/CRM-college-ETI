import { describe, expect, it } from "vitest";

import {
    roomCreateSchema,
    roomDeleteQuerySchema,
    roomListQuerySchema,
    roomUpdateSchema,
} from "../../src/modules/rooms/rooms.schema.js";

describe("rooms schemas", () => {
    it("validates and trims room create input", () => {
        const parsed = roomCreateSchema.parse({
            name: "  Room 304  ",
            description: "  Third floor  ",
            capacity: "12",
            tags: [" Projector ", "Whiteboard"],
        });

        expect(parsed).toEqual({
            name: "Room 304",
            description: "Third floor",
            capacity: 12,
            tags: ["Projector", "Whiteboard"],
        });
    });

    it("rejects capacity <= 0, empty name, or unknown fields", () => {
        expect(roomCreateSchema.safeParse({ name: "  ", capacity: 4 }).success).toBe(false);
        expect(roomCreateSchema.safeParse({ name: "A", capacity: 0 }).success).toBe(false);
        expect(roomCreateSchema.safeParse({ name: "A", capacity: -3 }).success).toBe(false);
        expect(
            roomCreateSchema.safeParse({ name: "A", capacity: 4, extra: "nope" }).success,
        ).toBe(false);
    });

    it("requires at least one field on update", () => {
        expect(roomUpdateSchema.safeParse({}).success).toBe(false);
        expect(roomUpdateSchema.safeParse({ capacity: 6 }).success).toBe(true);
    });

    it("parses list query filters for minCapacity and comma-separated tags", () => {
        const parsed = roomListQuerySchema.parse({
            minCapacity: "5",
            tags: "Projector, Soundproof , ",
        });
        expect(parsed).toEqual({
            minCapacity: 5,
            tags: ["Projector", "Soundproof"],
        });
    });

    it("parses delete confirm flag", () => {
        expect(roomDeleteQuerySchema.parse({ confirm: "true" })).toEqual({ confirm: true });
        expect(roomDeleteQuerySchema.parse({})).toEqual({ confirm: false });
    });
});
