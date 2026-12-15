import { beforeEach, describe, expect, it, vi } from "vitest";

import { AUTH_MESSAGES } from "../../src/modules/auth/auth.constants.js";
import { AuthController } from "../../src/modules/auth/auth.controller.js";
import authRoutes from "../../src/modules/auth/auth.routes.js";
import { clearAuthCookie, setAuthCookie } from "../../src/utils/auth-cookie.util.js";

import type { Request, Response } from "express";
import type { AuthService } from "../../src/modules/auth/auth.service.js";

vi.mock("#modules/auth/auth.service.js", () => ({
    authService: { login: vi.fn() },
}));
vi.mock("#utils/auth-cookie.util.js", () => ({
    setAuthCookie: vi.fn(),
    clearAuthCookie: vi.fn(),
}));

describe("AuthController", () => {
    let service: { login: ReturnType<typeof vi.fn> };
    let controller: AuthController;

    beforeEach(() => {
        service = { login: vi.fn().mockResolvedValue("signed-jwt") };
        controller = new AuthController(service as unknown as AuthService);
    });

    it("logs in using req.ip, sets auth cookie, and returns 200", async () => {
        const req = {
            body: { email: "user@example.com", password: "secret" },
            ip: "203.0.113.10",
            socket: {},
        } as unknown as Request;
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        } as unknown as Response;

        await controller.login(req, res);

        expect(service.login).toHaveBeenCalledExactlyOnceWith(req.body, "203.0.113.10");
        expect(setAuthCookie).toHaveBeenCalledExactlyOnceWith(res, "signed-jwt");
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({ success: true, message: AUTH_MESSAGES.LOGIN });
    });

    it("falls back to req.socket.remoteAddress when req.ip is absent", async () => {
        const req = {
            body: { email: "user@example.com", password: "secret" },
            socket: { remoteAddress: "198.51.100.5" },
        } as unknown as Request;
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        } as unknown as Response;

        await controller.login(req, res);

        expect(service.login).toHaveBeenCalledWith(req.body, "198.51.100.5");
    });

    it("throws 500 when client IP cannot be determined", async () => {
        const req = {
            body: { email: "user@example.com", password: "secret" },
            socket: {},
        } as unknown as Request;
        const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;

        await expect(controller.login(req, res)).rejects.toMatchObject({ status: 500 });
        expect(service.login).not.toHaveBeenCalled();
        expect(setAuthCookie).not.toHaveBeenCalled();
    });

    it("clears auth cookie and returns 200 on logout", async () => {
        const req = {} as Request;
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        } as unknown as Response;

        await controller.logout(req, res);

        expect(clearAuthCookie).toHaveBeenCalledExactlyOnceWith(res);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({ success: true, message: AUTH_MESSAGES.LOGOUT });
    });
});

describe("authRoutes", () => {
    it("registers POST /login (PUBLIC + Origin + Body validation) and POST /logout (Origin + isAuth + ALL_ROLES)", () => {
        const loginLayer = authRoutes.stack.find(
            (entry) =>
                entry.route?.path === "/login" &&
                (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.post,
        );
        const logoutLayer = authRoutes.stack.find(
            (entry) =>
                entry.route?.path === "/logout" &&
                (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.post,
        );

        expect(loginLayer?.route?.stack).toHaveLength(4);
        expect(logoutLayer?.route?.stack).toHaveLength(4);
    });
});
