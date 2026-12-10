import { z } from "zod";

import { timeTypeMultiplierSchema } from "#modules/time-types/time-type.schema.js";

export const projectParamsSchema = z.object({
    projectId: z.uuid("Не вірний формат id"),
});

export const projectTimeTypeParamsSchema = projectParamsSchema.extend({
    id: z.uuid("Не вірний формат id"),
});

// Omitted multiplier takes the default of the company type's work policy.
export const projectTimeTypeCreateSchema = z.strictObject({
    timeTypeId: z.uuid(),
    multiplier: timeTypeMultiplierSchema.optional(),
});

export const projectTimeTypeMultiplierSchema = z.strictObject({
    multiplier: timeTypeMultiplierSchema,
});
