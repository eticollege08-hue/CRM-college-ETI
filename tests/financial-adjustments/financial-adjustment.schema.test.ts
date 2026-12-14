import { describe, expect, it } from "vitest";

import {
    financialAdjustmentCreateSchema,
    financialAdjustmentListSchema,
} from "../../src/modules/financial-adjustments/financial-adjustment.schema.js";

const valid = {
    employeeId: "22222222-2222-4222-8222-222222222222",
    type: "BONUS",
    amount: 100.25,
    currency: "EUR",
    reason: "  Overtime  ",
};

describe("financialAdjustmentCreateSchema", () => {
    it("accepts a valid body and trims text", () => {
        expect(financialAdjustmentCreateSchema.parse(valid)).toEqual({
            ...valid,
            reason: "Overtime",
        });
    });

    it("rejects companyId and other unknown fields", () => {
        expect(
            financialAdjustmentCreateSchema.safeParse({ ...valid, companyId: "x" }).success,
        ).toBe(false);
    });

    it.each([0, -1, 1.005, 10000000000])("rejects amount %s", (amount) => {
        expect(financialAdjustmentCreateSchema.safeParse({ ...valid, amount }).success).toBe(false);
    });

    it("rejects unknown type, currency and empty reason", () => {
        expect(financialAdjustmentCreateSchema.safeParse({ ...valid, type: "FINE" }).success).toBe(
            false,
        );
        expect(
            financialAdjustmentCreateSchema.safeParse({ ...valid, currency: "GBP" }).success,
        ).toBe(false);
        expect(financialAdjustmentCreateSchema.safeParse({ ...valid, reason: " " }).success).toBe(
            false,
        );
    });
});

describe("financialAdjustmentListSchema", () => {
    it("accepts empty and filtered queries", () => {
        expect(financialAdjustmentListSchema.parse({})).toEqual({});
        expect(financialAdjustmentListSchema.parse({ type: "DEDUCTION" })).toEqual({
            type: "DEDUCTION",
        });
    });

    it("rejects an invalid employeeId and unknown params", () => {
        expect(financialAdjustmentListSchema.safeParse({ employeeId: "1" }).success).toBe(false);
        expect(financialAdjustmentListSchema.safeParse({ page: "1" }).success).toBe(false);
    });

    it("parses an optional effectiveAt into a Date", () => {
        expect(financialAdjustmentCreateSchema.parse(valid)).not.toHaveProperty("effectiveAt");
        expect(
            financialAdjustmentCreateSchema.parse({
                ...valid,
                effectiveAt: "2026-11-20T10:00:00+02:00",
            }).effectiveAt,
        ).toEqual(new Date("2026-11-20T08:00:00.000Z"));
        expect(
            financialAdjustmentCreateSchema.safeParse({ ...valid, effectiveAt: "yesterday" })
                .success,
        ).toBe(false);
    });
});
