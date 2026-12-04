import { z } from "zod";

const intervalShape = {
    startedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    endedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
};

// status, approval and rejection fields are system-managed and rejected as unknown keys.
export const timeEntryCreateSchema = z.strictObject({
    employeeId: z.uuid(),
    typeId: z.uuid(),
    projectId: z.uuid(),
    ...intervalShape,
});

// The employee stays fixed after creation.
export const timeEntryUpdateSchema = z.strictObject({
    ...intervalShape,
    typeId: z.uuid().optional(),
    // Omitted keeps the current project; an entry can never be left without one.
    projectId: z.uuid().optional(),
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
