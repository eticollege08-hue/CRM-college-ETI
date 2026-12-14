import { describe, expect, it, vi } from "vitest";

import router from "../../src/modules/rooms/rooms.router.js";

import type { NextFunction, Request, RequestHandler, Response } from "express";

vi.mock("../../src/modules/rooms/rooms.controller.js", () => ({
    roomsController: {
        getAll: vi.fn(),
        getTags: vi.fn(),
        getById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
    },
}));

describe("rooms router access rules", () => {
    function getHandlers(path: string, method: "get" | "post" | "patch" | "delete") {
        const layer = router.stack.find(
            (entry) =>
                entry.route?.path === path &&
                (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.[
                    method
                ],
        );
        return (layer?.route?.stack ?? []).map((entry) => entry.handle as RequestHandler);
    }

    it.each(["WORKER", "HR", "RECRUITER"] as const)(
        "denies %s from creating rooms with 404",
        (role) => {
            const handlers = getHandlers("/", "post");
            // handlers[0] = checkAuthOrigin, handlers[1] = accessFor(["OWNER", "MANAGER"])
            const access = handlers[1]!;
            const next = vi.fn();
            const res = {
                status: vi.fn().mockReturnThis(),
                json: vi.fn(),
            } as unknown as Response;
            access({ user: { role } } as unknown as Request, res, next as unknown as NextFunction);
            expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
        },
    );

    it.each(["OWNER", "MANAGER"] as const)("allows %s to create rooms", (role) => {
        const handlers = getHandlers("/", "post");
        const access = handlers[1]!;
        const next = vi.fn();
        access(
            { user: { role } } as unknown as Request,
            {} as Response,
            next as unknown as NextFunction,
        );
        expect(next).toHaveBeenCalledWith();
    });
});
