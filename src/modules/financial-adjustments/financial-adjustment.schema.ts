import { Currency, FinancialAdjustmentType } from "@prisma/client";
import { z } from "zod";

import { FINANCIAL_ADJUSTMENT_AMOUNT_MAX } from "./financial-adjustment.constants.js";

const amountSchema = z
    .number()
    .finite()
    .positive()
    .max(FINANCIAL_ADJUSTMENT_AMOUNT_MAX)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: "Amount must have at most 2 decimal places",
    });

export const financialAdjustmentCreateSchema = z.strictObject({
    employeeId: z.uuid(),
    type: z.enum(FinancialAdjustmentType),
    amount: amountSchema,
    currency: z.enum(Currency),
    reason: z.string().trim().min(1).max(255),
    description: z.string().trim().min(1).max(2000).optional(),
    // Defaults to the creation moment; set it to put the adjustment into another period.
    effectiveAt: z.iso
        .datetime({ offset: true })
        .transform((value) => new Date(value))
        .optional(),
});

export const financialAdjustmentListSchema = z.strictObject({
    employeeId: z.uuid().optional(),
    type: z.enum(FinancialAdjustmentType).optional(),
});
