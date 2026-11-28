import { describe, expect, it } from "vitest";

import {
    payrollCreateSchema,
    payrollUpdateSchema,
} from "../../src/modules/payrolls/payroll.schema.js";

const period = { periodStart: "2026-11-01T00:00:00Z", periodEnd: "2026-11-16T00:00:00+02:00" };

describe("payroll schemas", () => {
    it("parses both bounds into Date instants", () => {
        const parsed = payrollCreateSchema.parse(period);

        expect(parsed.periodEnd.toISOString()).toBe("2026-11-15T22:00:00.000Z");
    });

    it("rejects removed and unknown fields", () => {
        expect(
            payrollCreateSchema.safeParse({ ...period, paymentDate: period.periodEnd }).success,
        ).toBe(false);
        expect(payrollCreateSchema.safeParse({ ...period, companyId: "x" }).success).toBe(false);
        expect(payrollCreateSchema.safeParse({ ...period, isActive: false }).success).toBe(false);
    });

    it("requires at least one bound on update", () => {
        expect(payrollUpdateSchema.safeParse({}).success).toBe(false);
        expect(payrollUpdateSchema.safeParse({ periodEnd: period.periodEnd }).success).toBe(true);
    });
});
