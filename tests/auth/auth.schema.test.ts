import { describe, expect, it } from "vitest";

import { authLoginSchema } from "../../src/schemas/auth.schema.js";
import { jwtPayloadSchema, jwtSchema } from "../../src/schemas/jwt.schema.js";

describe("authLoginSchema", () => {
    it("trims and lowercases valid email and accepts valid password", () => {
        const parsed = authLoginSchema.parse({
            email: "  User@Example.COM ",
            password: "StrongPassword123!",
        });
        expect(parsed).toEqual({
            email: "user@example.com",
            password: "StrongPassword123!",
        });
    });

    it("rejects invalid emails, empty passwords, >72 UTF-8 byte passwords, and unknown keys", () => {
        expect(authLoginSchema.safeParse({ email: "not-an-email", password: "pass" }).success).toBe(
            false,
        );
        expect(authLoginSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
        expect(
            authLoginSchema.safeParse({
                email: "a@b.com",
                password: "🔒".repeat(19), // 19 * 4 = 76 UTF-8 bytes
            }).success,
        ).toBe(false);
        expect(
            authLoginSchema.safeParse({
                email: "a@b.com",
                password: "pass",
                companyId: "extra",
            }).success,
        ).toBe(false);
    });
});

describe("jwtSchema & jwtPayloadSchema", () => {
    const validPayload = {
        userId: "550e8400-e29b-41d4-a716-446655440000",
        role: "OWNER" as const,
        companyId: "550e8400-e29b-41d4-a716-4466554400c1",
    };

    it("accepts valid payload and full JWT claims", () => {
        expect(jwtPayloadSchema.parse(validPayload)).toEqual(validPayload);
        expect(jwtSchema.parse({ ...validPayload, exp: 2000000000, iat: 1999996400 })).toEqual({
            ...validPayload,
            exp: 2000000000,
            iat: 1999996400,
        });
    });

    it("rejects invalid role, non-UUID ids, non-positive exp, or extra fields", () => {
        expect(jwtPayloadSchema.safeParse({ ...validPayload, role: "ADMIN" }).success).toBe(false);
        expect(jwtPayloadSchema.safeParse({ ...validPayload, companyId: "bad" }).success).toBe(
            false,
        );
        expect(jwtSchema.safeParse({ ...validPayload, exp: 0 }).success).toBe(false);
        expect(jwtSchema.safeParse({ ...validPayload, exp: 100, admin: true }).success).toBe(false);
    });
});
