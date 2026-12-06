import { z } from "zod";
export const notificationPageSchema = z.strictObject({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const notificationInputSchema = z.strictObject({
    companyId: z.uuid(),
    recipientAccountId: z.uuid(),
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
