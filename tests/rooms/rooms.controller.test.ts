import { describe, expect, it, vi } from "vitest";

import { HttpStatus } from "#constants/http-status.constants.js";
import { RoomsController } from "../../src/modules/rooms/rooms.controller.js";

import type { Request, Response } from "express";
import type { RoomsService } from "../../src/modules/rooms/rooms.service.js";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const userId = "550e8400-e29b-41d4-a716-446655440001";
const roomId = "550e8400-e29b-41d4-a716-446655440011";

function mockResponse() {
    const res = {
        status: vi.fn(),
        json: vi.fn(),
    } as unknown as Response;
    vi.mocked(res.status).mockReturnValue(res);
    return res;
}

describe("RoomsController", () => {
    const service = {
        getAll: vi.fn(),
        getTagCatalog: vi.fn(),
        getById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
    };
    const controller = new RoomsController(service as unknown as RoomsService);

    it("lists rooms and tags filtered by query params", async () => {
        service.getAll.mockResolvedValue([]);
        service.getTagCatalog.mockResolvedValue({ predefined: [], custom: [], all: [] });
        const req = {
            user: { userId, role: "WORKER", companyId },
            query: { minCapacity: "4", tags: "Projector,Soundproof" },
        } as unknown as Request;
        const res = mockResponse();

        await controller.getAll(req, res);

        expect(service.getAll).toHaveBeenCalledWith(companyId, {
            minCapacity: 4,
            tags: ["Projector", "Soundproof"],
        });
        expect(res.status).toHaveBeenCalledWith(HttpStatus.OK);
    });

    it("creates a room and returns 201", async () => {
        const created = { id: roomId, name: "Orion", capacity: 8, tags: [] };
        service.create.mockResolvedValue(created);
        const req = {
            user: { userId, role: "OWNER", companyId },
            body: { name: "Orion", capacity: 8, tags: [] },
        } as unknown as Request;
        const res = mockResponse();

        await controller.create(req, res);

        expect(service.create).toHaveBeenCalledWith(req.body, companyId);
        expect(res.status).toHaveBeenCalledWith(HttpStatus.CREATED);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, room: created }),
        );
    });

    it("passes confirm flag on delete", async () => {
        const req = {
            user: { userId, role: "MANAGER", companyId },
            params: { id: roomId },
            query: { confirm: "true" },
        } as unknown as Request;
        const res = mockResponse();

        await controller.delete(req, res);

        expect(service.delete).toHaveBeenCalledWith(roomId, companyId, true);
        expect(res.status).toHaveBeenCalledWith(HttpStatus.OK);
    });
});
