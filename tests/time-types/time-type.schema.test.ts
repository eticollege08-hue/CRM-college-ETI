import { describe, expect, it } from "vitest";

import {
    timeTypeCreateSchema,
    timeTypeMultiplierSchema,
    timeTypeRenameSchema,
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

    it("rejects unknown fields and empty names", () => {
        expect(timeTypeRenameSchema.safeParse({ name: "A", multiplier: 1 }).success).toBe(false);
        expect(timeTypeRenameSchema.safeParse({ name: "   " }).success).toBe(false);
    });

    it("requires multiplier and allows an optional name for versioning", () => {
        expect(timeTypeMultiplierSchema.safeParse({ name: "A" }).success).toBe(false);
        expect(timeTypeMultiplierSchema.safeParse({ multiplier: 1.5 }).success).toBe(true);
        expect(timeTypeMultiplierSchema.safeParse({ multiplier: 1.5, name: "B" }).success).toBe(
            true,
        );
    });
});
