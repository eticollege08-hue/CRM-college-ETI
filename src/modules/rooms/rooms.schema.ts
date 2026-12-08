import { z } from "zod";

const tagSchema = z.string().trim().min(1).max(60);

const roomFields = {
    name: z.string().trim().min(1, "Name or number is required.").max(100),
    description: z.string().trim().max(1000).nullable().optional(),
    capacity: z.coerce
        .number()
        .int("Capacity must be a whole number.")
        .min(1, "Capacity must be greater than 0.")
        .max(10000),
};

export const roomCreateSchema = z.strictObject({
    ...roomFields,
    tags: z.array(tagSchema).max(50).default([]),
});

export const roomUpdateSchema = z
    .strictObject({
        ...roomFields,
        tags: z.array(tagSchema).max(50),
    })
    .partial()
    .refine((data) => Object.keys(data).length > 0, "Provide at least one field to update.");

export const roomListQuerySchema = z.strictObject({
    minCapacity: z.coerce.number().int().min(1).max(10000).optional(),
    tags: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .transform((value) => {
            if (value === undefined) return [];
            const raw = Array.isArray(value) ? value : value.split(",");
            return raw.map((item) => item.trim()).filter((item) => item.length > 0);
        }),
});

export const roomDeleteQuerySchema = z.strictObject({
    confirm: z
        .enum(["true", "false"])
        .optional()
        .transform((value) => value === "true"),
});
