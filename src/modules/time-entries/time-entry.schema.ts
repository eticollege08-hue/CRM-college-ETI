import { z } from "zod";

const intervalShape = {
    startedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    endedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
};

const titleSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().min(1).max(4000);

// status, approval and rejection fields are system-managed and rejected as unknown keys.
export const timeEntryCreateSchema = z.strictObject({
    employeeId: z.uuid(),
    typeId: z.uuid(),
    projectId: z.uuid(),
    title: titleSchema,
    description: descriptionSchema.optional(),
    ...intervalShape,
});

// null clears the description; the employee stays fixed after creation.
export const timeEntryUpdateSchema = z.strictObject({
    ...intervalShape,
    typeId: z.uuid().optional(),
    // Omitted keeps the current project; an entry can never be left without one.
    projectId: z.uuid().optional(),
    title: titleSchema.optional(),
    description: descriptionSchema.nullable().optional(),
});

export const timeEntryRejectSchema = z.strictObject({
    rejectionReason: z.string().trim().min(1).max(1000),
});

export const timeEntryListSchema = z.strictObject({
    employeeId: z.uuid(),
    from: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    to: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
