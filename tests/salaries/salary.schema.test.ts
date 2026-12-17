import { describe, expect, it } from "vitest";

import {
    salaryCreateSchema,
    salaryReplaceSchema,
} from "../../src/modules/salaries/salary.schema.js";

describe("salary schemas", () => {
    it("parses the effective date as a calendar day and upper-cases the currency", () => {
        expect(
            salaryCreateSchema.parse({
                amount: 4200.5,
                currency: "usd",
                effectiveFrom: "2026-11-01",
            }),
        ).toEqual({
            amount: 4200.5,
            currency: "USD",
            effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
        });
        expect(salaryCreateSchema.parse({ amount: 0, currency: "UAH" })).toEqual({
            amount: 0,
            currency: "UAH",
        });
    });

    it.each([-1, 0.001, 10000000000, Number.NaN, "100"])("rejects amount %s", (amount) => {
        expect(salaryCreateSchema.safeParse({ amount, currency: "UAH" }).success).toBe(false);
    });

    it("rejects an unknown currency, a bad date and unknown fields", () => {
        expect(salaryCreateSchema.safeParse({ amount: 1, currency: "BTC" }).success).toBe(false);
        expect(
            salaryCreateSchema.safeParse({
                amount: 1,
                currency: "UAH",
                effectiveFrom: "2026-02-30",
            }).success,
        ).toBe(false);
        expect(
            salaryCreateSchema.safeParse({ amount: 1, currency: "UAH", employeeId: "x" }).success,
        ).toBe(false);
    });

    it("does not let a replacement move the date", () => {
        expect(
            salaryReplaceSchema.safeParse({
                amount: 1,
                currency: "UAH",
                effectiveFrom: "2026-11-01",
            }).success,
        ).toBe(false);
    });
});
