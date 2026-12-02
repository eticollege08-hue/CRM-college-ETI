import { z } from "zod";

import { TIME_TYPE_MESSAGES, TIME_TYPE_MULTIPLIER_MAX } from "./time-type.constants.js";

export const timeTypeNameSchema = z.string().trim().min(1).max(100);

export const timeTypeMultiplierSchema = z
    .number()
    .finite()
    .min(0)
    .max(TIME_TYPE_MULTIPLIER_MAX)
    // Tolerates float noise such as 0.1 + 0.2 while rejecting a third decimal place.
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
        message: "Multiplier must have at most 2 decimal places",
    });

export const timeTypeCreateSchema = z.strictObject({
    name: timeTypeNameSchema,
    multiplier: timeTypeMultiplierSchema,
});

export const timeTypeUpdateSchema = z
    .strictObject({
        name: timeTypeNameSchema.optional(),
        multiplier: timeTypeMultiplierSchema.optional(),
    })
    .refine((value) => value.name !== undefined || value.multiplier !== undefined, {
        message: TIME_TYPE_MESSAGES.NO_CHANGES,
    });
