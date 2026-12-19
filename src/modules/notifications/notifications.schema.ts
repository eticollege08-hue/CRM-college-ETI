import { z } from "zod";

import { NOTIFICATION_CHANNEL_PATTERN } from "./notifications.constants.js";

export const notificationPageSchema = z.strictObject({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const notificationChannelSchema = z.string().regex(NOTIFICATION_CHANNEL_PATTERN);

const notificationBaseSchema = z.strictObject({
    companyId: z.uuid(),
    recipientAccountIds: z
        .array(z.uuid())
        .min(1)
        .max(1000)
        .transform((ids) => [...new Set(ids)]),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(2000),
    targetPath: z
        .string()
        .max(512)
        .regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/)
        .optional(),
    deduplicationKey: z.string().min(1).max(120).optional(),
    readAt: z.date().optional(),
});

function notificationType<T extends string, P extends z.ZodType>(type: T, payload: P) {
    return notificationBaseSchema.extend({ type: z.literal(type), payload });
}

// Registry of notification types: drivers format messages by type and read details from payload.
// Add a producer's type here with the payload its drivers need.
export const notificationInputSchema = z.discriminatedUnion("type", [
    notificationType("system.message", z.strictObject({}).default({})),
    notificationType("project.member_added", z.strictObject({ projectId: z.uuid() })),
    notificationType("project.owner_assigned", z.strictObject({ projectId: z.uuid() })),
    notificationType(
        "project.status_changed",
        z.strictObject({
            projectId: z.uuid(),
            status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"]),
        }),
    ),
    notificationType(
        "project.deadline_approaching",
        z.strictObject({
            projectId: z.uuid(),
            deadline: z.iso.date(),
            daysLeft: z.number().int().min(0),
        }),
    ),
    // Payment types carry only ids: the amount stays in the CRM (see NOTIFICATION_EXTERNAL_CONTENT).
    notificationType("payment.submitted", z.strictObject({ paymentId: z.uuid() })),
    notificationType("payment.rejected", z.strictObject({ paymentId: z.uuid() })),
    notificationType("payment.paid", z.strictObject({ paymentId: z.uuid() })),
]);
