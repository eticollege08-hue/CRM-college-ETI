import { createHash, randomBytes } from "node:crypto";

import { getTelegramConfig } from "#config/telegram.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { isExternalContentAllowed } from "#modules/notifications/notifications.constants.js";
import { notificationsService } from "#modules/notifications/notifications.service.js";
import { TelegramApiError, telegramBotService } from "#services/telegram-bot.service.js";
import { ApiError } from "#utils/error.util.js";

import {
    TELEGRAM_BOT_REPLIES,
    TELEGRAM_CHANNEL,
    TELEGRAM_DELIVERY_ERRORS,
    TELEGRAM_LINK_TTL_MS,
    TELEGRAM_MESSAGES,
    TELEGRAM_WORKER,
} from "./telegram.constants.js";
import { telegramRepository } from "./telegram.repository.js";

import type { NotificationsService } from "#modules/notifications/notifications.service.js";
import type { TelegramBotService, TelegramUpdate } from "#services/telegram-bot.service.js";
import type { TelegramRepository } from "./telegram.repository.js";

type Owner = {
    companyId: string;
    userAccountId: string;
};

type Delivery = Awaited<ReturnType<NotificationsService["claimDeliveries"]>>[number];

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function formatTelegramMessage(
    notification: { type: string; title: string; body: string; targetPath: string | null },
    appBaseUrl: string | null,
) {
    const full = isExternalContentAllowed(notification.type);
    const text = full
        ? `${notification.title}\n\n${notification.body}`
        : TELEGRAM_BOT_REPLIES.GENERIC_NOTIFICATION;
    return appBaseUrl && notification.targetPath
        ? `${text}\n\n${appBaseUrl}${notification.targetPath}`
        : text;
}

export class TelegramService {
    constructor(
        private readonly repository: TelegramRepository = telegramRepository,
        private readonly bot: TelegramBotService = telegramBotService,
        private readonly notifications: NotificationsService = notificationsService,
    ) {}

    // Every process that creates notifications must call this, otherwise nothing is queued.
    registerChannel() {
        if (getTelegramConfig().enabled) this.notifications.registerChannel(TELEGRAM_CHANNEL);
    }

    async status(owner: Owner) {
        if (!getTelegramConfig().enabled) {
            return { enabled: false, connected: false, connectedAt: null };
        }
        const connection = await this.repository.find(owner);
        return {
            enabled: true,
            connected: Boolean(connection?.chatId),
            connectedAt: connection?.connectedAt ?? null,
        };
    }

    async createLink(owner: Owner) {
        const config = getTelegramConfig();
        if (!config.enabled) throw new ApiError(HttpStatus.CONFLICT, TELEGRAM_MESSAGES.DISABLED);

        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MS);
        await this.repository.saveLinkToken(owner, hashToken(token), expiresAt);
        return { url: `https://t.me/${config.botUsername}?start=${token}`, expiresAt };
    }

    async disconnect(owner: Owner) {
        await this.repository.delete(owner);
    }

    async handleUpdate(update: TelegramUpdate) {
        const message = update.message;
        // Group chats are ignored: personal notifications must not land in a shared chat.
        if (!message?.text || message.chat.type !== "private") return;

        const chatId = String(message.chat.id);
        const token = /^\/start\s+([\w-]{1,64})$/.exec(message.text.trim())?.[1];
        let reply = TELEGRAM_BOT_REPLIES.HOW_TO_CONNECT;
        if (token) {
            const connected = await this.repository.connect(hashToken(token), chatId, new Date());
            reply = connected ? TELEGRAM_BOT_REPLIES.CONNECTED : TELEGRAM_BOT_REPLIES.INVALID_LINK;
        }

        try {
            await this.bot.sendMessage(chatId, reply);
        } catch {
            // The reply is a courtesy; the connection itself is already stored.
        }
    }

    // Returns the number of claimed deliveries, so the worker knows whether to wait.
    async deliverPending() {
        const config = getTelegramConfig();
        if (!config.enabled) return 0;

        const deliveries = await this.notifications.claimDeliveries(
            TELEGRAM_CHANNEL,
            TELEGRAM_WORKER.BATCH_SIZE,
        );
        for (const delivery of deliveries) await this.deliver(delivery, config.appBaseUrl);
        return deliveries.length;
    }

    private async deliver(delivery: Delivery, appBaseUrl: string | null) {
        const { claim, notification, recipient } = delivery;
        const chatId = await this.repository.findChatId(
            notification.companyId,
            recipient.accountId,
        );
        if (!chatId) {
            await this.notifications.markDeliveryFailed(
                claim,
                TELEGRAM_DELIVERY_ERRORS.NOT_CONNECTED,
                false,
            );
            return;
        }

        try {
            await this.bot.sendMessage(chatId, formatTelegramMessage(notification, appBaseUrl));
        } catch (error) {
            const status = error instanceof TelegramApiError ? error.status : null;
            if (status === 403) {
                await this.repository.deleteChat(
                    notification.companyId,
                    recipient.accountId,
                    chatId,
                );
                await this.notifications.markDeliveryFailed(
                    claim,
                    TELEGRAM_DELIVERY_ERRORS.BOT_BLOCKED,
                    false,
                );
                return;
            }
            const message =
                error instanceof TelegramApiError ? error.message : "Telegram request failed.";
            await this.notifications.markDeliveryFailed(claim, message, status !== 400);
            return;
        }

        await this.notifications.markDeliverySent(claim);
    }
}

export const telegramService = new TelegramService();
