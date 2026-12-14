import { z } from "zod";

export const TIMESHEET_STATUS_FILTERS = ["reported", "billed", "approved"] as const;

// ?month=2026-12&hide=approved&people=<id>,<id>&projects=<id>.
// All optional: this month, everyone visible, every project.
const list = z.string().transform((value) => value.split(",").filter(Boolean));

export const timesheetQuerySchema = z.object({
    month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
    hide: list.pipe(z.array(z.enum(TIMESHEET_STATUS_FILTERS))).default([]),
    people: list.pipe(z.array(z.uuid()).max(200)).default([]),
    projects: list.pipe(z.array(z.uuid()).max(200)).default([]),
});
