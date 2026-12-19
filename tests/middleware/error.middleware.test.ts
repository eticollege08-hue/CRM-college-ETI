import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { errorHandler } from "../../src/middlewares/error.middleware.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { Request, Response } from "express";

function createRes() {
    return {
        headersSent: false,
        setHeader: vi.fn().mockReturnThis(),
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        render: vi.fn().mockReturnThis(),
    };
}

describe("errorHandler", () => {
    it("returns API JSON with Cache-Control: no-store for 4xx ApiError", () => {
        const req = { originalUrl: "/api/employees" } as Request;
        const res = createRes();

        errorHandler(new ApiError(409, "Conflict"), req, res as unknown as Response, vi.fn());

        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            message: "Conflict",
            details: [],
        });
    });

    it("masks 403 FORBIDDEN as 404 NOT_FOUND on API routes", () => {
        const req = { originalUrl: "/api/auth/login" } as Request;
        const res = createRes();

        errorHandler(new ApiError(403, "Forbidden."), req, res as unknown as Response, vi.fn());

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            message: "Element not found.",
            details: [],
        });
    });

    it("masks unexpected 500 ApiError and preserves 502 Bad Gateway", () => {
        const req = { originalUrl: "/api/events" } as Request;
        const res500 = createRes();
        errorHandler(
            new ApiError(500, "DB secret leak"),
            req,
            res500 as unknown as Response,
            vi.fn(),
        );
        expect(res500.status).toHaveBeenCalledWith(500);
        expect(res500.json).toHaveBeenCalledWith(
            expect.objectContaining({ message: "Internal server error." }),
        );

        const res502 = createRes();
        errorHandler(
            new ApiError(502, "Upstream failed"),
            req,
            res502 as unknown as Response,
            vi.fn(),
        );
        expect(res502.status).toHaveBeenCalledWith(502);
        expect(res502.json).toHaveBeenCalledWith(
            expect.objectContaining({ message: "Upstream failed" }),
        );
    });

    it("maps ZodError to 422 with field details including unrecognized keys", () => {
        const req = { originalUrl: "/api/projects" } as Request;
        const res = createRes();
        const result = z.strictObject({ name: z.string() }).safeParse({ extra: 1 });
        if (result.success) throw new Error("Expected ZodError");

        errorHandler(result.error, req, res as unknown as Response, vi.fn());

        expect(res.status).toHaveBeenCalledWith(422);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            message: "Please correct the highlighted fields.",
            details: expect.arrayContaining([
                expect.objectContaining({ field: "name" }),
                expect.objectContaining({ field: "extra", message: "This field is not allowed." }),
            ]),
        });
    });

    it.each([
        ["P2002", 409],
        ["P2003", 422],
        ["P2025", 404],
    ])("maps Prisma error %s to HTTP %i", (code, expectedStatus) => {
        const req = { originalUrl: "/api/teams" } as Request;
        const res = createRes();
        const prismaErr = new PrismaClientKnownRequestError("err", {
            code,
            clientVersion: "5.22.0",
        });

        errorHandler(prismaErr, req, res as unknown as Response, vi.fn());

        expect(res.status).toHaveBeenCalledWith(expectedStatus);
    });

    it("renders error page for non-API routes", () => {
        const req = { originalUrl: "/calendar" } as Request;
        const res = createRes();

        errorHandler(new ApiError(404, "Not found"), req, res as unknown as Response, vi.fn());

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.render).toHaveBeenCalledWith("error", {
            status: 404,
            message: "Page not found.",
        });
    });

    it("delegates to next when headers are already sent", () => {
        const req = { originalUrl: "/api/files" } as Request;
        const res = createRes();
        res.headersSent = true;
        const next = vi.fn();

        errorHandler(new Error("boom"), req, res as unknown as Response, next);

        expect(next).toHaveBeenCalledWith(expect.any(ApiError));
        expect(res.json).not.toHaveBeenCalled();
    });
});
