import { NOTIFICATION_DELIVERY } from "./notifications.constants.js";
import { notificationsRepository } from "./notifications.repository.js";
import { notificationChannelSchema, notificationInputSchema } from "./notifications.schema.js";

import type { Prisma } from "@prisma/client";
import type { NotificationsRepository } from "./notifications.repository.js";
import type {
    DeliveryClaim,
    NotificationInput,
    NotificationPage,
    NotifyResult,
    Recipient,
} from "./notifications.types.js";

export class NotificationsService {
    private readonly channels = new Set<string>();

    constructor(private readonly repository: NotificationsRepository = notificationsRepository) {}

    // Drivers register their channel at startup; notifications created afterwards are queued for it.
    registerChannel(channel: string) {
        this.channels.add(notificationChannelSchema.parse(channel));
    }

    // Pass the caller's transaction so notifications and their queued deliveries roll back with it.
    async notify(input: NotificationInput, tx?: Prisma.TransactionClient): Promise<NotifyResult> {
        const data = notificationInputSchema.parse(input);
        const channels = [...this.channels];

        const write = async (db: Prisma.TransactionClient): Promise<NotifyResult> => {
            const active = new Set(
                await this.repository.findActiveRecipientIds(
                    data.companyId,
                    data.recipientAccountIds,
                    db,
                ),
            );
            const recipients = data.recipientAccountIds.filter((id) => active.has(id));
            const created = recipients.length
                ? await this.repository.createMany(data, recipients, db)
                : [];
            await this.repository.createDeliveries(created, channels, db);

            const createdFor = new Set(created.map((row) => row.recipientAccountId));
            return {
                created: created.map((row) => ({
                    notificationId: row.id,
                    recipientAccountId: row.recipientAccountId,
                })),
                duplicateRecipientIds: recipients.filter((id) => !createdFor.has(id)),
                skippedRecipientIds: data.recipientAccountIds.filter((id) => !active.has(id)),
            };
        };

        return tx ? write(tx) : this.repository.transaction(write);
    }

    async list(recipient: Recipient, query: NotificationPage) {
        const rows = await this.repository.list(recipient, query);
        return {
            notifications: rows.slice(0, query.limit),
            page: query.page,
            limit: query.limit,
            hasNext: rows.length > query.limit,
        };
    }

    unreadCount(recipient: Recipient) {
        return this.repository.unreadCount(recipient);
    }

    markRead(recipient: Recipient, id: string) {
        return this.repository.markRead(recipient, id);
    }

    markAllRead(recipient: Recipient) {
        return this.repository.markAllRead(recipient);
    }

    // Delivery is at-least-once: a driver must finish each claim with markDeliverySent/Failed
    // before the lease expires, otherwise the delivery is claimed again.
    async claimDeliveries(channel: string, limit: number = NOTIFICATION_DELIVERY.MAX_CLAIM_BATCH) {
        const queue = notificationChannelSchema.parse(channel);
        const size = Math.min(
            Math.max(Math.trunc(limit), 1),
            NOTIFICATION_DELIVERY.MAX_CLAIM_BATCH,
        );

        await this.repository.failExpiredLeases(queue);
        const ids = await this.repository.claim(queue, size);
        if (!ids.length) return [];

        const deliveries = await this.repository.findDeliveries(ids);
        const inactive = deliveries.filter(
            ({ notification: { recipient } }) =>
                !recipient.isActive || recipient.company.deletedAt !== null,
        );
        if (inactive.length) {
            await this.repository.markSkipped(
                inactive.map((delivery) => delivery.id),
                NOTIFICATION_DELIVERY.RECIPIENT_INACTIVE_ERROR,
            );
        }

        return deliveries
            .filter((delivery) => !inactive.includes(delivery))
            .map(({ id, attempts, notification: { recipient, ...notification } }) => ({
                claim: { id, attempt: attempts } satisfies DeliveryClaim,
                channel: queue,
                notification,
                recipient: {
                    accountId: recipient.id,
                    email: recipient.email,
                    ...recipient.employee,
                },
            }));
    }

    async markDeliverySent(claim: DeliveryClaim) {
        const { count } = await this.repository.markSent(claim);
        return count === 1;
    }

    // Retryable failures return to the queue with exponential backoff until MAX_ATTEMPTS.
    // The error is stored for operators, so drivers must not pass tokens or provider responses.
    async markDeliveryFailed(claim: DeliveryClaim, error: string, retryable = true) {
        const lastError = error.slice(0, NOTIFICATION_DELIVERY.LAST_ERROR_MAX_LENGTH);
        if (!retryable || claim.attempt >= NOTIFICATION_DELIVERY.MAX_ATTEMPTS) {
            const { count } = await this.repository.markFailed(claim, lastError);
            return count === 1;
        }

        const delaySeconds = Math.min(
            NOTIFICATION_DELIVERY.RETRY_BASE_SECONDS * 2 ** (claim.attempt - 1),
            NOTIFICATION_DELIVERY.RETRY_MAX_SECONDS,
        );
        const { count } = await this.repository.retryLater(
            claim,
            new Date(Date.now() + delaySeconds * 1000),
            lastError,
        );
        return count === 1;
    }
}

export const notificationsService = new NotificationsService();
