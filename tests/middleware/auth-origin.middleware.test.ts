import { afterEach, describe, expect, it, vi } from "vitest";

import { checkAuthOrigin } from "../../src/middlewares/auth-origin.middleware.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { Request, Response } from "express";

vi.mock("#config/auth.config.js", () => ({
    getAuthAllowedOrigins: () => ["http://localhost:3000", "https://crm.example.com"],
}));

afterEach(() => {
    vi.clearAllMocks();
});

describe("checkAuthOrigin", () => {
    it("allows requests from configured origins", () => {
        const req = { headers: { origin: "https://crm.example.com" } } as Request;
        const next = vi.fn();

        checkAuthOrigin(req, {} as Response, next);

        expect(next).toHaveBeenCalledExactlyOnceWith();
    });

    it.each([undefined, "", "https://evil.example.com", "http://localhost:3001"])(
        "rejects missing or disallowed origin (%s) with 403",
        (origin) => {
            const req = { headers: origin === undefined ? {} : { origin } } as Request;
            const next = vi.fn();

            checkAuthOrigin(req, {} as Response, next);

            expect(next).toHaveBeenCalledExactlyOnceWith(expect.any(ApiError));
            expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
        },
    );
});
