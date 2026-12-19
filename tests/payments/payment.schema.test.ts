import { describe, expect, it } from "vitest";

import {
    paymentCancelSchema,
    paymentCreateSchema,
    paymentListSchema,
    paymentRejectSchema,
    paymentUpdateSchema,
} from "../../src/modules/payments/payment.schema.js";

const valid = { payrollEntryId: "22222222-2222-4222-8222-222222222222", amount: 100.25 };

describe("paymentCreateSchema", () => {
    it("accepts a valid body", () => {
        expect(paymentCreateSchema.parse(valid)).toEqual(valid);
    });

    it.each([0, -1, 1.005, 10000000000])("rejects amount %s", (amount) => {
        expect(paymentCreateSchema.safeParse({ ...valid, amount }).success).toBe(false);
    });

    it.each(["status", "paidAt", "companyId"])("rejects system-managed field %s", (field) => {
        expect(paymentCreateSchema.safeParse({ ...valid, [field]: "x" }).success).toBe(false);
    });

    it("validates list filters and applies pagination defaults", () => {
        expect(paymentListSchema.parse({})).toEqual({ page: 1, limit: 25 });
        expect(paymentListSchema.safeParse({ status: "DONE" }).success).toBe(false);
        expect(paymentListSchema.safeParse({ employeeId: "1" }).success).toBe(false);
        expect(paymentListSchema.safeParse({ limit: "101" }).success).toBe(false);
        expect(paymentListSchema.safeParse({ unknown: "x" }).success).toBe(false);
    });

    it("lets a draft change only its amount", () => {
        expect(paymentUpdateSchema.parse({ amount: 10.5 })).toEqual({ amount: 10.5 });
        expect(paymentUpdateSchema.safeParse({ amount: 0 }).success).toBe(false);
        expect(
            paymentUpdateSchema.safeParse({ amount: 1, payrollEntryId: valid.payrollEntryId })
                .success,
        ).toBe(false);
        expect(paymentUpdateSchema.safeParse({ amount: 1, status: "PAID" }).success).toBe(false);
    });

    it("requires a UUID payroll entry", () => {
        expect(paymentCreateSchema.safeParse({ ...valid, payrollEntryId: "1" }).success).toBe(
            false,
        );
    });
});

describe("paymentCancelSchema", () => {
    it("requires a non-empty reason and trims it", () => {
        expect(paymentCancelSchema.parse({ cancelReason: "  wrong IBAN " })).toEqual({
            cancelReason: "wrong IBAN",
        });
        expect(paymentCancelSchema.safeParse({ cancelReason: "  " }).success).toBe(false);
        expect(paymentCancelSchema.safeParse({}).success).toBe(false);
        expect(
            paymentCancelSchema.safeParse({ cancelReason: "x", status: "CANCELLED" }).success,
        ).toBe(false);
    });
});

describe("paymentRejectSchema", () => {
    it("requires a trimmed reason of up to 1000 characters", () => {
        expect(paymentRejectSchema.parse({ rejectReason: "  Wrong amount " })).toEqual({
            rejectReason: "Wrong amount",
        });
        expect(paymentRejectSchema.safeParse({}).success).toBe(false);
        expect(paymentRejectSchema.safeParse({ rejectReason: "   " }).success).toBe(false);
        expect(paymentRejectSchema.safeParse({ rejectReason: "x".repeat(1001) }).success).toBe(
            false,
        );
        expect(
            paymentRejectSchema.safeParse({ rejectReason: "x", status: "REJECTED" }).success,
        ).toBe(false);
    });

    it("accepts a payroll filter in the list query", () => {
        const payrollId = "44444444-4444-4444-8444-444444444444";
        expect(paymentListSchema.parse({ payrollId })).toMatchObject({ payrollId });
        expect(paymentListSchema.safeParse({ payrollId: "x" }).success).toBe(false);
    });
});
