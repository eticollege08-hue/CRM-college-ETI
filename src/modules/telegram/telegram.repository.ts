import prisma from "#config/prisma.config.js";

import type { PrismaClient } from "@prisma/client";

type Owner = {
    companyId: string;
    userAccountId: string;
};

export class TelegramRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    find(owner: Owner) {
        return this.db.telegramConnection.findFirst({
            where: owner,
            select: { chatId: true, connectedAt: true },
        });
    }

    saveLinkToken(owner: Owner, linkTokenHash: string, linkTokenExpiresAt: Date) {
        return this.db.telegramConnection.upsert({
            where: { userAccountId_companyId: owner },
            create: { ...owner, linkTokenHash, linkTokenExpiresAt },
            update: { linkTokenHash, linkTokenExpiresAt },
        });
    }

    delete(owner: Owner) {
        return this.db.telegramConnection.deleteMany({ where: owner });
    }

    // Consumes the token and moves the chat to its account in one transaction. A chat belongs
    // to one account at a time, so a previous owner of the chat is disconnected.
    connect(linkTokenHash: string, chatId: string, now: Date) {
        return this.db.$transaction(async (tx) => {
            const pending = await tx.telegramConnection.findFirst({
                where: {
                    linkTokenHash,
                    linkTokenExpiresAt: { gt: now },
                    userAccount: { isActive: true, company: { deletedAt: null } },
                },
                select: { id: true },
            });
            if (!pending) return false;

            await tx.telegramConnection.deleteMany({
                where: { chatId, id: { not: pending.id } },
            });
            const { count } = await tx.telegramConnection.updateMany({
                where: { id: pending.id, linkTokenHash },
                data: { chatId, connectedAt: now, linkTokenHash: null, linkTokenExpiresAt: null },
            });
            return count === 1;
        });
    }

    async findChatId(companyId: string, userAccountId: string) {
        const row = await this.db.telegramConnection.findFirst({
            where: { companyId, userAccountId },
            select: { chatId: true },
        });
        return row?.chatId ?? null;
    }

    deleteChat(companyId: string, userAccountId: string, chatId: string) {
        return this.db.telegramConnection.deleteMany({
            where: { companyId, userAccountId, chatId },
        });
    }
}

export const telegramRepository = new TelegramRepository();
