import prisma from "#config/prisma.config.js";
import type { PrismaClient } from "@prisma/client";
import type { NotificationInput, NotificationPage, Recipient } from "./notifications.types.js";
const select = {
    id: true,
    title: true,
    body: true,
    targetPath: true,
    createdAt: true,
    readAt: true,
} as const;
export class NotificationsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}
    async create(input: NotificationInput) {
        const { deduplicationKey } = input;
        if (deduplicationKey)
            return this.db.notification.upsert({
                where: {
                    companyId_recipientAccountId_deduplicationKey: {
                        companyId: input.companyId,
                        recipientAccountId: input.recipientAccountId,
                        deduplicationKey,
                    },
                },
                create: input,
                update: {},
                select,
            });
        return this.db.notification.create({ data: input, select });
    }
    list(recipient: Recipient, { page, limit }: NotificationPage) {
        return this.db.notification.findMany({
            where: recipient,
            select,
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
        return this.db.notification.findUniqueOrThrow({ where, select });
    }
    markAllRead(recipient: Recipient) {
        return this.db.notification.updateMany({
            where: { ...recipient, readAt: null },
            data: { readAt: new Date() },
        });
    }
}
export const notificationsRepository = new NotificationsRepository();
