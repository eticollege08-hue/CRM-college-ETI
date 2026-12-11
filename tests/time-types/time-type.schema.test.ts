import { describe, expect, it } from "vitest";

import {
    leavePolicyUpdateSchema,
    timeTypeUpdateSchema,
} from "../../src/modules/time-types/time-type.schema.js";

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

    describe("leave policy", () => {
        it("accepts any subset of policy fields and nulls for the accrual schedule", () => {
            expect(
                leavePolicyUpdateSchema.parse({
                    accrualAmount: 2,
                    accrualInterval: 1,
                    accrualUnit: "MONTH",
                }),
            ).toEqual({ accrualAmount: 2, accrualInterval: 1, accrualUnit: "MONTH" });
            expect(
                leavePolicyUpdateSchema.safeParse({ accrualInterval: null, accrualUnit: null })
                    .success,
            ).toBe(true);
        });

        it("requires at least one field and rejects unknown ones", () => {
            expect(leavePolicyUpdateSchema.safeParse({}).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ timeTypeId: "x" }).success).toBe(false);
        });

        it("keeps a CUSTOM interval as days: only DAY, WEEK, MONTH and YEAR exist", () => {
            expect(leavePolicyUpdateSchema.safeParse({ accrualUnit: "CUSTOM" }).success).toBe(
                false,
            );
            expect(
                leavePolicyUpdateSchema.safeParse({ accrualInterval: 45, accrualUnit: "DAY" })
                    .success,
            ).toBe(true);
        });

        it("validates day amounts, intervals and multipliers", () => {
            expect(leavePolicyUpdateSchema.safeParse({ initialGrant: -1 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ initialGrant: 0.5 }).success).toBe(true);
            expect(leavePolicyUpdateSchema.safeParse({ initialGrant: 1.005 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ accrualAmount: 10000 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ accrualInterval: 0 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ accrualInterval: 1.5 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ payMultiplier: -0.5 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ yearlyLimit: 15 }).success).toBe(true);
            expect(leavePolicyUpdateSchema.safeParse({ yearlyLimit: null }).success).toBe(true);
            expect(leavePolicyUpdateSchema.safeParse({ yearlyLimit: 0 }).success).toBe(false);
            expect(leavePolicyUpdateSchema.safeParse({ yearlyLimit: 1.005 }).success).toBe(false);
        });
    });
});
