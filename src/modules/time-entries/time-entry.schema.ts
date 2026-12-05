import { z } from "zod";

import { TIME_ENTRY_MESSAGES, TIME_ENTRY_MINUTES_PER_DAY } from "./time-entry.constants.js";

// Calendar day (Europe/Kyiv) as Prisma stores @db.Date: UTC midnight.
const workDateSchema = z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`));
const minutesSchema = z.number().int().min(1).max(TIME_ENTRY_MINUTES_PER_DAY);

// status, approval and rejection fields are system-managed and rejected as unknown keys.
export const timeEntryCreateSchema = z.strictObject({
    employeeId: z.uuid(),
    typeId: z.uuid(),
    projectId: z.uuid(),
    workDate: workDateSchema,
    minutes: minutesSchema,
});

// The employee stays fixed after creation; an entry can never be left without a project.
export const timeEntryUpdateSchema = z
    .strictObject({
        workDate: workDateSchema.optional(),
        minutes: minutesSchema.optional(),
        typeId: z.uuid().optional(),
        projectId: z.uuid().optional(),
    })
    .refine((data) => Object.values(data).some((value) => value !== undefined), {
        message: TIME_ENTRY_MESSAGES.EMPTY_UPDATE,
    });

export const timeEntryRejectSchema = z.strictObject({
    rejectionReason: z.string().trim().min(1).max(1000),
});

export const timeEntryListSchema = z.strictObject({
    employeeId: z.uuid(),
    from: workDateSchema,
    to: workDateSchema,
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
