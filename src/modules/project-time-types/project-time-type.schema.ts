import { z } from "zod";

import {
    timeTypeCreateSchema,
    timeTypeMultiplierSchema,
    timeTypeNameSchema,
} from "#modules/time-types/time-type.schema.js";

export const projectParamsSchema = z.object({
    projectId: z.uuid("Не вірний формат id"),
});

export const projectTimeTypeParamsSchema = projectParamsSchema.extend({
    id: z.uuid("Не вірний формат id"),
});

export const projectTimeTypeCreateSchema = timeTypeCreateSchema;

export const projectTimeTypeRenameSchema = z.strictObject({
    name: timeTypeNameSchema,
});

export const projectTimeTypeMultiplierSchema = z.strictObject({
    multiplier: timeTypeMultiplierSchema,
    name: timeTypeNameSchema.optional(),
});
