import { Currency } from "@prisma/client";
import { z } from "zod";

import { SALARY_MAX_AMOUNT } from "./salary.constants.js";

export const salaryAmountSchema = z
    .number()
    .finite()
    .nonnegative()
    .max(SALARY_MAX_AMOUNT)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: "Amount can have at most 2 decimal places",
    });

export const salaryCurrencySchema = z.string().trim().toUpperCase().pipe(z.enum(Currency));

export const salaryEmployeeParamsSchema = z.object({
    employeeId: z.uuid(),
});

export const salaryParamsSchema = salaryEmployeeParamsSchema.extend({
    id: z.uuid(),
});

// effectiveFrom defaults to today (Europe/Kyiv) in the service.
export const salaryCreateSchema = z.strictObject({
    amount: salaryAmountSchema,
    currency: salaryCurrencySchema,
    effectiveFrom: z.iso
        .date()
        .transform((value) => new Date(`${value}T00:00:00.000Z`))
        .optional(),
});

// A replacement keeps the date of the version it fixes.
export const salaryReplaceSchema = z.strictObject({
    amount: salaryAmountSchema,
    currency: salaryCurrencySchema,
});
