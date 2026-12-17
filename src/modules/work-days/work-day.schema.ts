import { z } from "zod";

import { parseDuration } from "#utils/duration.util.js";

import {
    WORK_DAY_COMMENT_MAX_LENGTH,
    WORK_DAY_MESSAGES,
    WORK_DAY_MINUTES_PER_DAY,
} from "./work-day.constants.js";

// Calendar day (Europe/Kyiv) as Prisma stores @db.Date: UTC midnight.
const workDateSchema = z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`));
// The form sends a duration such as "02h 30m"; parsing yields whole minutes.
const timeSchema = z
    .string()
    .transform((value, ctx) => {
        const minutes = parseDuration(value);
        if (minutes === null) {
            ctx.issues.push({
                code: "custom",
                message: WORK_DAY_MESSAGES.INVALID_TIME,
                input: value,
            });
            return z.NEVER;
        }

        return minutes;
    })
    .pipe(
        z
            .number()
            .int()
            .min(1, WORK_DAY_MESSAGES.TIME_RANGE)
            .max(WORK_DAY_MINUTES_PER_DAY, WORK_DAY_MESSAGES.TIME_RANGE),
    );
const commentSchema = z.string().trim().min(1).max(WORK_DAY_COMMENT_MAX_LENGTH);

// Always logged for the caller's own employee; the day is found or created by its date.
export const timeLogSchema = z.strictObject({
    workDate: workDateSchema,
    projectId: z.uuid(),
    typeId: z.uuid(),
    time: timeSchema,
    comment: commentSchema.optional(),
});

// comment: null clears it. An entry can never be left without a project.
export const timeEntryUpdateSchema = z
    .strictObject({
        time: timeSchema.optional(),
        comment: commentSchema.nullable().optional(),
        typeId: z.uuid().optional(),
        projectId: z.uuid().optional(),
    })
    .refine((data) => Object.values(data).some((value) => value !== undefined), {
        message: WORK_DAY_MESSAGES.EMPTY_UPDATE,
    });

export const workDayRejectSchema = z.strictObject({
    rejectionReason: z.string().trim().min(1).max(1000),
});

// Without employeeId: every day the caller may see (status=PENDING is a reviewer's queue).
export const workDayListSchema = z.strictObject({
    employeeId: z.uuid().optional(),
    status: z.enum(["DRAFT", "PENDING", "APPROVED", "REJECTED"]).optional(),
    from: workDateSchema.optional(),
    to: workDateSchema.optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
