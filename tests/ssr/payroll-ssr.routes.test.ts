import { describe, expect, it, vi } from "vitest";

import { isAuth } from "../../src/middlewares/auth.middleware.js";
import router from "../../src/modules/payroll-ssr/payroll-ssr.routes.js";

import type { NextFunction, Request, RequestHandler, Response } from "express";

vi.mock("../../src/middlewares/auth.middleware.js", () => ({ isAuth: vi.fn() }));
vi.mock("../../src/modules/payroll-ssr/payroll-ssr.controller.js", () => ({
    payrollPageController: { payrolls: vi.fn(), payrollMonth: vi.fn(), payments: vi.fn() },
}));

const handlers = (path: string) => {
    const layer = router.stack.find((entry) => entry.route?.path === path);
    return (layer?.route?.stack ?? []).map((entry) => entry.handle as RequestHandler);
};

const checkAccess = (path: string, role: string | undefined) => {
    const next = vi.fn() as NextFunction;
    const req = { user: role ? { role } : undefined } as unknown as Request;
    handlers(path)[1]?.(req, {} as Response, next);
    return next;
};

const PATHS = ["/payroll", "/payroll/:id", "/payments"];

describe("payroll SSR routes", () => {
    it.each(PATHS)("protects %s with isAuth and a role check", (path) => {
        const stack = handlers(path);

        expect(stack).toHaveLength(3);
        expect(stack[0]).toBe(isAuth);
    });

    it.each(
        PATHS.flatMap((path) =>
            ["OWNER", "HR", "MANAGER"].map((role): [string, string] => [path, role]),
        ),
    )("lets %s through for %s", (path, role) => {
        expect(checkAccess(path, role)).toHaveBeenCalledExactlyOnceWith();
    });

    it.each(
        PATHS.flatMap((path) =>
            ["RECRUITER", "WORKER", undefined].map((role): [string, string | undefined] => [
                path,
                role,
            ]),
        ),
    )("answers 404 on %s to %s", (path, role) => {
        expect(checkAccess(path, role)).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ status: 404 }),
        );
    });
});
