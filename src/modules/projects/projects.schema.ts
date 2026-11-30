import { z } from "zod";

export const projectCreateSchema = z.strictObject({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(1000),
    ownerId: z.uuid(),
    budget: z
        .string()
        .trim()
        .regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/)
        .optional(),
    deadline: z.iso.date().optional(),
    links: z
        .array(
            z
                .url()
                .max(2048)
                .refine((value) => /^https?:\/\//i.test(value)),
        )
        .max(20),
    teamIds: z
        .array(z.uuid())
        .max(200)
        .refine((ids) => new Set(ids).size === ids.length),
});

export const projectUpdateSchema = z
    .strictObject({
        title: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().min(1).max(1000).optional(),
        ownerId: z.uuid().nullable().optional(),
        budget: z
            .string()
            .trim()
            .regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/)
            .nullable()
            .optional(),
        deadline: z.iso.date().nullable().optional(),
        links: z
            .array(
                z
                    .url()
                    .max(2048)
                    .refine((value) => /^https?:\/\//i.test(value)),
            )
            .max(20)
            .optional(),
        teamIds: z
            .array(z.uuid())
            .max(200)
            .refine((ids) => new Set(ids).size === ids.length)
            .optional(),
        isActive: z.boolean().optional(),
    })
    .refine((data) => Object.keys(data).length > 0);

export const projectDeleteSchema = z.strictObject({
    confirmName: z.string().trim().min(1),
});
