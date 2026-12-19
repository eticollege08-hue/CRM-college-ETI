import { describe, expect, it, vi } from "vitest";
import { z, ZodError } from "zod";

import { validateBody, validateParams } from "../../src/middlewares/validate.middleware.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { Request, Response } from "express";

describe("validateBody", () => {
    const schema = z.object({ name: z.string().trim().min(1) });
    const middleware = validateBody(schema);

    it("parses valid body in strict mode and updates req.body", () => {
        const req = { body: { name: "  Alice  " } } as Request;
        const next = vi.fn();

        middleware(req, {} as Response, next);

        expect(req.body).toEqual({ name: "Alice" });
        expect(next).toHaveBeenCalledExactlyOnceWith();
    });

    it.each([null, undefined, ["a"], "string", 42])(
        "forwards 400 ApiError when body is non-object (%j)",
        (body) => {
            const req = { body } as Request;
            const next = vi.fn();

            middleware(req, {} as Response, next);

            expect(next).toHaveBeenCalledExactlyOnceWith(expect.any(ApiError));
            expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
        },
    );

    it("forwards ZodError on invalid fields or unknown keys", () => {
        const req = { body: { name: "Alice", extra: true } } as Request;
        const next = vi.fn();

        middleware(req, {} as Response, next);

        expect(next).toHaveBeenCalledExactlyOnceWith(expect.any(ZodError));
    });
});

describe("validateParams", () => {
    const schema = z.object({ id: z.uuid() });
    const middleware = validateParams(schema);

    it("parses valid string params and updates req.params", () => {
        const id = "550e8400-e29b-41d4-a716-446655440000";
        const req = { params: { id } } as unknown as Request;
        const next = vi.fn();

        middleware(req, {} as Response, next);

        expect(req.params.id).toBe(id);
        expect(next).toHaveBeenCalledExactlyOnceWith();
    });

    it("forwards ZodError when param is invalid", () => {
        const req = { params: { id: "not-a-uuid" } } as unknown as Request;
        const next = vi.fn();

        middleware(req, {} as Response, next);

        expect(next).toHaveBeenCalledExactlyOnceWith(expect.any(ZodError));
    });
});
