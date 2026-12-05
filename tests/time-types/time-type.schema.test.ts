import { describe, expect, it } from "vitest";

import { timeTypeUpdateSchema } from "../../src/modules/time-types/time-type.schema.js";

describe("time type schemas", () => {
    it("accepts a name, an active flag or a default multiplier", () => {
        expect(timeTypeUpdateSchema.parse({ name: "  Work  " })).toEqual({ name: "Work" });
        expect(timeTypeUpdateSchema.parse({ isActive: false })).toEqual({ isActive: false });
        expect(timeTypeUpdateSchema.parse({ defaultMultiplier: 1.25 })).toEqual({
            defaultMultiplier: 1.25,
        });
    });

    it("requires at least one field", () => {
        expect(timeTypeUpdateSchema.safeParse({}).success).toBe(false);
    });

    it.each(["type", "codeName", "companyId", "multiplier"])("rejects fixed field %s", (field) => {
        expect(timeTypeUpdateSchema.safeParse({ name: "Work", [field]: "x" }).success).toBe(false);
    });

    it("validates name and multiplier bounds", () => {
        expect(timeTypeUpdateSchema.safeParse({ name: "   " }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ defaultMultiplier: -1 }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ defaultMultiplier: 1000 }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ defaultMultiplier: 1.255 }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ defaultMultiplier: 0.1 + 0.2 }).success).toBe(true);
        expect(timeTypeUpdateSchema.safeParse({ isActive: "no" }).success).toBe(false);
    });
});
