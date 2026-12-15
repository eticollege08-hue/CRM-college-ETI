import { afterEach, describe, expect, it, vi } from "vitest";

import { clearAuthCookie, setAuthCookie } from "../../src/utils/auth-cookie.util.js";
import { getAuthUser } from "../../src/utils/auth-user.util.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { Request, Response } from "express";

vi.mock("#config/auth.config.js", () => ({
    getAuthCookieSecure: () => true,
}));
vi.mock("#config/jwt.config.js", () => ({
    getJwtConfig: () => ({ expiresIn: 3600 }),
}));

afterEach(() => {
    vi.clearAllMocks();
});

describe("auth-cookie.util", () => {
    it("sets HttpOnly SameSite=Lax cookie with maxAge and Cache-Control: no-store", () => {
        const res = { cookie: vi.fn(), setHeader: vi.fn() } as unknown as Response;

        setAuthCookie(res, "jwt-token");

        expect(res.cookie).toHaveBeenCalledWith("crm_access_token", "jwt-token", {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/",
            maxAge: 3600 * 1000,
        });
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    });

    it("clears cookie with matching options and Cache-Control: no-store", () => {
        const res = { clearCookie: vi.fn(), setHeader: vi.fn() } as unknown as Response;

        clearAuthCookie(res);

        expect(res.clearCookie).toHaveBeenCalledWith("crm_access_token", {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/",
        });
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    });
});

describe("getAuthUser", () => {
    it("returns req.user when present and throws 401 when missing", () => {
        const user = {
            userId: "550e8400-e29b-41d4-a716-446655440000",
            role: "OWNER" as const,
            companyId: "550e8400-e29b-41d4-a716-4466554400c1",
            exp: 2000000000,
        };
        expect(getAuthUser({ user } as unknown as Request)).toEqual(user);
        expect(() => getAuthUser({} as Request)).toThrow(ApiError);
    });
});
