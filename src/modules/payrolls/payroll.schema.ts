import { z } from "zod";

const dateTimeSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const payrollCreateSchema = z.strictObject({
    periodStart: dateTimeSchema,
    periodEnd: dateTimeSchema,
});

export const payrollUpdateSchema = payrollCreateSchema
    .partial()
    .refine((data) => data.periodStart !== undefined || data.periodEnd !== undefined, {
        message: "At least one of periodStart or periodEnd is required",
    });
