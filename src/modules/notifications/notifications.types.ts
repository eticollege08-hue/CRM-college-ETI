import type { z } from "zod";

import type { notificationInputSchema, notificationPageSchema } from "./notifications.schema.js";

export type NotificationInput = z.input<typeof notificationInputSchema>;
export type ParsedNotificationInput = z.output<typeof notificationInputSchema>;
export type NotificationType = ParsedNotificationInput["type"];
export type NotificationPage = z.infer<typeof notificationPageSchema>;

export type Recipient = {
    companyId: string;
    recipientAccountId: string;
};

export type NotifyResult = {
    created: { notificationId: string; recipientAccountId: string }[];
    // Already notified under the same deduplication key; nothing new was stored or queued.
    duplicateRecipientIds: string[];
    // Unknown, deactivated or belonging to a deleted company.
    skippedRecipientIds: string[];
};

// Identifies one claim of a delivery, so a driver whose lease expired cannot finish a newer claim.
export type DeliveryClaim = {
    id: string;
    attempt: number;
};
