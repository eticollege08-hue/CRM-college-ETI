import { describe, expect, it } from "vitest";

import {
    timeTypeCreateSchema,
    timeTypeUpdateSchema,
} from "../../src/modules/time-types/time-type.schema.js";

describe("time type schemas", () => {
    it("accepts a trimmed name and a multiplier with two decimals", () => {
        const result = timeTypeCreateSchema.parse({ name: "  Paid Day Off ", multiplier: 0.8 });

        expect(result).toEqual({ name: "Paid Day Off", multiplier: 0.8 });
    });

    it("accepts zero and the maximum multiplier", () => {
        expect(timeTypeCreateSchema.safeParse({ name: "A", multiplier: 0 }).success).toBe(true);
        expect(timeTypeCreateSchema.safeParse({ name: "A", multiplier: 999.99 }).success).toBe(
            true,
        );
    });

    it.each([-0.01, 1000, 1.234, Number.NaN])("rejects multiplier %s", (multiplier) => {
        expect(timeTypeCreateSchema.safeParse({ name: "A", multiplier }).success).toBe(false);
    });

    it("requires both fields on create and rejects unknown ones", () => {
        expect(timeTypeCreateSchema.safeParse({ name: "A" }).success).toBe(false);
        expect(timeTypeCreateSchema.safeParse({ multiplier: 1 }).success).toBe(false);
        expect(
            timeTypeCreateSchema.safeParse({ name: "A", multiplier: 1, isActive: 1 }).success,
        ).toBe(false);
    });

    it("updates the name, the multiplier or both, but never nothing", () => {
        expect(timeTypeUpdateSchema.safeParse({ name: "B" }).success).toBe(true);
        expect(timeTypeUpdateSchema.safeParse({ multiplier: 1.5 }).success).toBe(true);
        expect(timeTypeUpdateSchema.safeParse({ name: "B", multiplier: 1.5 }).success).toBe(true);
        expect(timeTypeUpdateSchema.safeParse({}).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ name: "   " }).success).toBe(false);
        expect(timeTypeUpdateSchema.safeParse({ name: "B", extra: 1 }).success).toBe(false);
    });
});
