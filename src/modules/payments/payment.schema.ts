import { PaymentStatus } from "@prisma/client";
import { z } from "zod";

import { PAYMENT_AMOUNT_MAX } from "./payment.constants.js";

const amountSchema = z
    .number()
    .finite()
    .positive()
    .max(PAYMENT_AMOUNT_MAX)
    // Tolerates float noise while rejecting a third decimal place.
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: "Amount must have at most 2 decimal places",
    });

// status and paidAt are system-managed and rejected as unknown keys.
export const paymentCreateSchema = z.strictObject({
    payrollEntryId: z.uuid(),
    amount: amountSchema,
});

// Only the amount of a DRAFT may change; the entry stays fixed.
export const paymentUpdateSchema = z.strictObject({
    amount: amountSchema,
});

// An APPROVED payment that will not be paid out; the reason is kept with it.
export const paymentCancelSchema = z.strictObject({
    cancelReason: z.string().trim().min(1).max(1000),
});

// A PENDING payment that will not be approved; the reason is kept with it like a cancel reason.
export const paymentRejectSchema = z.strictObject({
    rejectReason: z.string().trim().min(1).max(1000),
});

export const paymentListSchema = z.strictObject({
    payrollEntryId: z.uuid().optional(),
    payrollId: z.uuid().optional(),
    employeeId: z.uuid().optional(),
    status: z.enum(PaymentStatus).optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
