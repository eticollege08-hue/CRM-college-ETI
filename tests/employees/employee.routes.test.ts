import { describe, expect, it, vi } from "vitest";

import { EMPLOYEE_MESSAGES } from "../../src/modules/employees/employee.constants.js";
import { EmployeeController } from "../../src/modules/employees/employee.controller.js";
import employeeRouter from "../../src/modules/employees/employee.routes.js";

import type { Role } from "@prisma/client";
import type { Request, RequestHandler, Response } from "express";
import type { EmployeeService } from "../../src/modules/employees/employee.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const ALL_ROLES: Role[] = ["OWNER", "MANAGER", "HR", "RECRUITER", "WORKER"];
const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const userId = "550e8400-e29b-41d4-a716-446655440000";
const employeeId = "550e8400-e29b-41d4-a716-446655440002";

function getHandlers(method: "get" | "post" | "patch" | "delete" | "put", path: string) {
    const layer = employeeRouter.stack.find(
        (entry) =>
            entry.route?.path === path &&
            (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.[method],
    );
    return (layer?.route?.stack ?? []).map((entry) => entry.handle as RequestHandler);
}

function checkRoleAccess(middleware: RequestHandler, allowed: Role[]) {
    for (const role of ALL_ROLES) {
        const next = vi.fn();
        middleware(
            { user: { userId, companyId, role, exp: 2000000000 } } as unknown as Request,
            {} as Response,
            next,
        );
        if (allowed.includes(role)) {
            expect(next).toHaveBeenCalledExactlyOnceWith();
        } else {
            expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
        }
    }
}

describe("employeeRoutes RBAC", () => {
    it("allows ALL_ROLES on GET /, GET /:id, GET /:id/photo, PUT /:id/photo", () => {
        checkRoleAccess(getHandlers("get", "/")[0]!, ALL_ROLES);
        checkRoleAccess(getHandlers("get", "/:id")[0]!, ALL_ROLES);
        checkRoleAccess(getHandlers("get", "/:id/photo")[0]!, ALL_ROLES);
        checkRoleAccess(getHandlers("put", "/:id/photo")[0]!, ALL_ROLES);
    });

    it("restricts POST / to OWNER and RECRUITER", () => {
        const handlers = getHandlers("post", "/");
        expect(handlers).toHaveLength(4);
        checkRoleAccess(handlers[0]!, ["OWNER", "RECRUITER"]);
    });

    it("restricts DELETE /:id to OWNER and HR", () => {
        const handlers = getHandlers("delete", "/:id");
        expect(handlers).toHaveLength(4);
        checkRoleAccess(handlers[0]!, ["OWNER", "HR"]);
    });

    it("restricts PATCH /:id to OWNER, HR, and MANAGER", () => {
        const handlers = getHandlers("patch", "/:id");
        expect(handlers).toHaveLength(5);
        // handlers[0] = checkAuthOrigin, handlers[1] = accessFor
        checkRoleAccess(handlers[1]!, ["OWNER", "HR", "MANAGER"]);
    });
});

describe("EmployeeController", () => {
    const actor = { userId, companyId, role: "OWNER" as const, exp: 2000000000 };

    it("lists employees using parsed query and authenticated user", async () => {
        const service = {
            list: vi.fn().mockResolvedValue({ employees: [], total: 0 }),
        };
        const controller = new EmployeeController(service as unknown as EmployeeService);
        const res = { json: vi.fn() } as unknown as Response;

        await controller.list({ user: actor, query: { limit: "10" } } as unknown as Request, res);

        expect(service.list).toHaveBeenCalledWith(actor, expect.objectContaining({ limit: 10 }));
        expect(res.json).toHaveBeenCalledWith({ success: true, employees: [], total: 0 });
    });

    it("gets single employee by id", async () => {
        const service = { getById: vi.fn().mockResolvedValue({ id: employeeId }) };
        const controller = new EmployeeController(service as unknown as EmployeeService);
        const res = { json: vi.fn() } as unknown as Response;

        await controller.get(
            { user: actor, params: { id: employeeId } } as unknown as Request,
            res,
        );

        expect(service.getById).toHaveBeenCalledWith(employeeId, actor);
        expect(res.json).toHaveBeenCalledWith({ success: true, employee: { id: employeeId } });
    });

    it("dismisses employee with optional replacementManagerId", async () => {
        const replacementId = "550e8400-e29b-41d4-a716-446655440009";
        const service = { dismiss: vi.fn().mockResolvedValue(undefined) };
        const controller = new EmployeeController(service as unknown as EmployeeService);
        const res = { json: vi.fn() } as unknown as Response;

        await controller.dismiss(
            {
                user: actor,
                params: { id: employeeId },
                body: { replacementManagerId: replacementId },
            } as unknown as Request,
            res,
        );

        expect(service.dismiss).toHaveBeenCalledWith(employeeId, actor, replacementId);
        expect(res.json).toHaveBeenCalledWith({
            success: true,
            message: EMPLOYEE_MESSAGES.DELETED,
        });
    });

    it("serves employee photo with private no-store and nosniff headers", async () => {
        const bytes = Buffer.from([1, 2, 3]);
        const service = {
            getPhoto: vi.fn().mockResolvedValue({ mimeType: "image/png", bytes }),
        };
        const controller = new EmployeeController(service as unknown as EmployeeService);
        const res = {
            set: vi.fn().mockReturnThis(),
            type: vi.fn().mockReturnThis(),
            send: vi.fn().mockReturnThis(),
        } as unknown as Response;

        await controller.photo(
            { user: actor, params: { id: employeeId } } as unknown as Request,
            res,
        );

        expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");
        expect(res.set).toHaveBeenCalledWith("X-Content-Type-Options", "nosniff");
        expect(res.type).toHaveBeenCalledWith("image/png");
        expect(res.send).toHaveBeenCalledWith(bytes);
    });

    it("updates employee and returns 200", async () => {
        const service = { update: vi.fn().mockResolvedValue(undefined) };
        const controller = new EmployeeController(service as unknown as EmployeeService);
        const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;

        await controller.update(
            {
                user: actor,
                params: { id: employeeId },
                body: { position: "Lead" },
            } as unknown as Request,
            res,
        );

        expect(service.update).toHaveBeenCalledWith(employeeId, actor, { position: "Lead" });
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({
            success: true,
            message: EMPLOYEE_MESSAGES.UPDATED,
        });
    });
});
