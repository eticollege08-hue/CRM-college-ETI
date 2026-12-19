import { describe, expect, it, vi } from "vitest";

import eventRouter from "../../src/modules/events/event.router.js";

import type { Role } from "@prisma/client";
import type { Request, RequestHandler, Response } from "express";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const ALL_ROLES: Role[] = ["OWNER", "MANAGER", "HR", "RECRUITER", "WORKER"];
const userId = "550e8400-e29b-41d4-a716-446655440000";
const companyId = "550e8400-e29b-41d4-a716-4466554400c1";

function getHandlers(method: "get" | "post" | "patch" | "delete", path: string) {
    const layer = eventRouter.stack.find(
        (entry) =>
            entry.route?.path === path &&
            (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.[method],
    );
    return (layer?.route?.stack ?? []).map((entry) => entry.handle as RequestHandler);
}

function checkAllRolesAllowed(middleware: RequestHandler) {
    for (const role of ALL_ROLES) {
        const next = vi.fn();
        middleware(
            { user: { userId, companyId, role, exp: 2000000000 } } as unknown as Request,
            {} as Response,
            next,
        );
        expect(next).toHaveBeenCalledExactlyOnceWith();
    }
    const deniedNext = vi.fn();
    middleware({} as Request, {} as Response, deniedNext);
    expect(deniedNext).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
}

describe("eventRouter", () => {
    it("registers GET / and GET /:id with accessFor(ALL_ROLES)", () => {
        const listHandlers = getHandlers("get", "/");
        expect(listHandlers).toHaveLength(2);
        checkAllRolesAllowed(listHandlers[0]!);

        const getByIdHandlers = getHandlers("get", "/:id");
        expect(getByIdHandlers).toHaveLength(3);
        checkAllRolesAllowed(getByIdHandlers[0]!);
    });

    it.each<
        [method: "post" | "patch" | "delete", path: string, expectedLen: number, accessIdx: number]
    >([
        ["post", "/", 4, 1],
        ["patch", "/:id", 5, 1],
        ["delete", "/:id", 5, 1],
        ["post", "/:id/participants", 5, 1],
        ["delete", "/:id/participants/:employeeId", 4, 1],
    ])(
        "protects %s %s with checkAuthOrigin, accessFor(ALL_ROLES), and validation",
        (method, path, expectedLen, accessIdx) => {
            const handlers = getHandlers(method, path);
            expect(handlers).toHaveLength(expectedLen);

            // handlers[0] is checkAuthOrigin: missing Origin should fail with 403
            const originNext = vi.fn();
            handlers[0]!({ headers: {} } as Request, {} as Response, originNext);
            expect(originNext).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));

            checkAllRolesAllowed(handlers[accessIdx]!);
        },
    );
});
