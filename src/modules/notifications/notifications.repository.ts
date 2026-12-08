import prisma from "#config/prisma.config.js";

import { NOTIFICATION_DELIVERY } from "./notifications.constants.js";

import type { Prisma, PrismaClient } from "@prisma/client";
import type {
    DeliveryClaim,
    NotificationPage,
    ParsedNotificationInput,
    Recipient,
} from "./notifications.types.js";

type Db = Prisma.TransactionClient;

const inboxSelect = {
    id: true,
    type: true,
    title: true,
    body: true,
    targetPath: true,
    createdAt: true,
    readAt: true,
} as const;

const deliverySelect = {
    id: true,
    channel: true,
    attempts: true,
    notification: {
        select: {
            id: true,
            companyId: true,
            type: true,
            payload: true,
            title: true,
            body: true,
            targetPath: true,
            createdAt: true,
            recipient: {
                select: {
                    id: true,
                    email: true,
                    isActive: true,
                    company: { select: { deletedAt: true } },
                    employee: {
                        select: {
                            fullName: true,
                            phoneNumber: true,
                            slack: true,
                            telegram: true,
                            viber: true,
                            whatsapp: true,
                            discord: true,
                        },
                    },
                },
            },
        },
    },
} as const;

export class NotificationsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    transaction<T>(operation: (tx: Db) => Promise<T>) {
        return this.db.$transaction(operation);
    }

    async findActiveRecipientIds(companyId: string, accountIds: string[], tx: Db = this.db) {
        const accounts = await tx.userAccount.findMany({
            where: {
                companyId,
                id: { in: accountIds },
                isActive: true,
                company: { deletedAt: null },
            },
            select: { id: true },
        });
        return accounts.map((account) => account.id);
    }

    createMany(input: ParsedNotificationInput, recipientAccountIds: string[], tx: Db = this.db) {
        return tx.notification.createManyAndReturn({
            data: recipientAccountIds.map((recipientAccountId) => ({
                companyId: input.companyId,
                recipientAccountId,
                type: input.type,
                payload: input.payload,
                title: input.title,
                body: input.body,
                targetPath: input.targetPath,
                deduplicationKey: input.deduplicationKey,
                readAt: input.readAt,
            })),
            skipDuplicates: true,
            select: { id: true, companyId: true, recipientAccountId: true },
        });
    }

    async createDeliveries(
        notifications: { id: string; companyId: string }[],
        channels: string[],
        tx: Db = this.db,
    ) {
        if (!notifications.length || !channels.length) return;
        await tx.notificationDelivery.createMany({
            data: notifications.flatMap((notification) =>
                channels.map((channel) => ({
                    notificationId: notification.id,
                    companyId: notification.companyId,
                    channel,
                })),
            ),
        });
    }

    list(recipient: Recipient, { page, limit }: NotificationPage) {
        return this.db.notification.findMany({
            where: recipient,
            select: inboxSelect,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * limit,
            take: limit + 1,
        });
    }

    unreadCount(recipient: Recipient) {
        return this.db.notification.count({ where: { ...recipient, readAt: null } });
    }

    async markRead(recipient: Recipient, id: string) {
        const where = { ...recipient, id };
        await this.db.notification.updateMany({
            where: { ...where, readAt: null },
            data: { readAt: new Date() },
        });
        return this.db.notification.findUniqueOrThrow({ where, select: inboxSelect });
    }

    markAllRead(recipient: Recipient) {
        return this.db.notification.updateMany({
            where: { ...recipient, readAt: null },
            data: { readAt: new Date() },
        });
    }

    failExpiredLeases(channel: string) {
        return this.db.notificationDelivery.updateMany({
            where: {
                channel,
                status: "PROCESSING",
                lockedUntil: { lt: new Date() },
                attempts: { gte: NOTIFICATION_DELIVERY.MAX_ATTEMPTS },
            },
            data: {
                status: "FAILED",
                lockedUntil: null,
                lastError: NOTIFICATION_DELIVERY.LEASE_EXPIRED_ERROR,
            },
        });
    }

    async claim(channel: string, limit: number) {
        const rows = await this.db.$queryRaw<{ id: string }[]>`
            UPDATE "notification_deliveries"
            SET "status" = 'PROCESSING',
                "attempts" = "attempts" + 1,
                "locked_until" = now() + ${NOTIFICATION_DELIVERY.LEASE_SECONDS}::int * interval '1 second',
                "updated_at" = now()
            WHERE "id" IN (
                SELECT "id" FROM "notification_deliveries"
                WHERE "channel" = ${channel}
                    AND "attempts" < ${NOTIFICATION_DELIVERY.MAX_ATTEMPTS}::int
                    AND (
                        ("status" = 'PENDING' AND "available_at" <= now())
                        OR ("status" = 'PROCESSING' AND "locked_until" < now())
                    )
                ORDER BY "available_at"
                LIMIT ${limit}::int
                FOR UPDATE SKIP LOCKED
            )
            RETURNING "id"`;
        return rows.map((row) => row.id);
    }

    findDeliveries(ids: string[]) {
        return this.db.notificationDelivery.findMany({
            where: { id: { in: ids } },
            orderBy: { availableAt: "asc" },
            select: deliverySelect,
        });
    }

    markSkipped(ids: string[], reason: string) {
        return this.db.notificationDelivery.updateMany({
            where: { id: { in: ids }, status: "PROCESSING" },
            data: { status: "SKIPPED", lockedUntil: null, lastError: reason },
        });
    }

    markSent(claim: DeliveryClaim) {
        return this.db.notificationDelivery.updateMany({
            where: this.claimed(claim),
            data: { status: "SENT", sentAt: new Date(), lockedUntil: null, lastError: null },
        });
    }

    retryLater(claim: DeliveryClaim, availableAt: Date, lastError: string) {
        return this.db.notificationDelivery.updateMany({
            where: this.claimed(claim),
            data: { status: "PENDING", availableAt, lockedUntil: null, lastError },
        });
    }

    markFailed(claim: DeliveryClaim, lastError: string) {
        return this.db.notificationDelivery.updateMany({
            where: this.claimed(claim),
            data: { status: "FAILED", lockedUntil: null, lastError },
        });
    }

    private claimed({ id, attempt }: DeliveryClaim) {
        return { id, status: "PROCESSING", attempts: attempt } as const;
    }
}

export const notificationsRepository = new NotificationsRepository();
