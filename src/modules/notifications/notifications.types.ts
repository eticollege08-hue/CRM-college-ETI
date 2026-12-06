import type { z } from "zod";
import type { notificationInputSchema, notificationPageSchema } from "./notifications.schema.js";
export type NotificationInput = z.infer<typeof notificationInputSchema>;
export type NotificationPage = z.infer<typeof notificationPageSchema>;
export type Recipient = Pick<NotificationInput, "companyId" | "recipientAccountId">;
