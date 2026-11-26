import { z } from "zod";

import { TIME_TYPE_MULTIPLIER_MAX } from "./time-type.constants.js";

const nameSchema = z.string().trim().min(1).max(100);

const multiplierSchema = z
    .number()
    .finite()
    .min(0)
    .max(TIME_TYPE_MULTIPLIER_MAX)
    // Tolerates float noise such as 0.1 + 0.2 while rejecting a third decimal place.
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: "Multiplier must have at most 2 decimal places",
    });

export const timeTypeCreateSchema = z.strictObject({
    name: nameSchema,
    multiplier: multiplierSchema,
});

export const timeTypeRenameSchema = z.strictObject({
    name: nameSchema,
});

export const timeTypeMultiplierSchema = z.strictObject({
    multiplier: multiplierSchema,
    name: nameSchema.optional(),
});
