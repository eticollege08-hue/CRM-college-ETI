import { describe, expect, it, vi } from "vitest";

import { isAuth } from "../../src/middlewares/auth.middleware.js";
import router from "../../src/modules/settings-ssr/settings-ssr.routes.js";
import { settingsPageController } from "../../src/modules/settings-ssr/settings-ssr.controller.js";

import type { NextFunction, Request, RequestHandler, Response } from "express";

vi.mock("../../src/middlewares/auth.middleware.js", () => ({ isAuth: vi.fn() }));
vi.mock("../../src/modules/settings-ssr/settings-ssr.controller.js", () => ({
    settingsPageController: { settings: vi.fn() },
}));

const handlers = () => {
    const layer = router.stack.find((entry) => entry.route?.path === "/settings");
    return (layer?.route?.stack ?? []).map((entry) => entry.handle as RequestHandler);
};

const checkAccess = (role: string | undefined) => {
    const next = vi.fn() as NextFunction;
    const req = { user: role ? { role } : undefined } as unknown as Request;
    handlers()[1]?.(req, {} as Response, next);
    return next;
};

describe("settings SSR routes", () => {
    it("protects /settings with isAuth and renders through the controller", async () => {
        vi.mocked(settingsPageController.settings).mockResolvedValue(undefined);
        const stack = handlers();
        const req = {} as Request;
        const res = {} as Response;
        const next = vi.fn() as NextFunction;

        await stack[2]?.(req, res, next);

        expect(stack).toHaveLength(3);
        expect(stack[0]).toBe(isAuth);
        expect(settingsPageController.settings).toHaveBeenCalledExactlyOnceWith(req, res, next);
    });

    it.each(["OWNER", "MANAGER"])("lets %s through", (role) => {
        expect(checkAccess(role)).toHaveBeenCalledExactlyOnceWith();
    });

    it.each(["HR", "RECRUITER", "WORKER", undefined])("answers 404 to %s", (role) => {
        const next = checkAccess(role);

        expect(next).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 404 }));
    });
});
