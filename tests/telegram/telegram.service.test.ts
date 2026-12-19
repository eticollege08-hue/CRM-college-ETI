import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

import {
    formatTelegramMessage,
    TelegramService,
} from "../../src/modules/telegram/telegram.service.js";
import { TelegramApiError } from "../../src/services/telegram-bot.service.js";

import type { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import type { TelegramRepository } from "../../src/modules/telegram/telegram.repository.js";
import type { TelegramBotService } from "../../src/services/telegram-bot.service.js";

const owner = { companyId: "company-1", userAccountId: "account-1" };
const claim = { id: "delivery-1", attempt: 1 };
const notification = {
    companyId: "company-1",
    type: "project.member_added",
    title: "New project",
    body: "You were added to CRM",
    targetPath: "/projects/1",
};

const repository = {
    find: vi.fn(),
    saveLinkToken: vi.fn(),
    delete: vi.fn(),
    connect: vi.fn(),
    findChatId: vi.fn(),
    deleteChat: vi.fn(),
};
const bot = { sendMessage: vi.fn() };
const notifications = {
    registerChannel: vi.fn(),
    claimDeliveries: vi.fn(),
    markDeliverySent: vi.fn(),
    markDeliveryFailed: vi.fn(),
};
const service = new TelegramService(
    repository as unknown as TelegramRepository,
    bot as unknown as TelegramBotService,
    notifications as unknown as NotificationsService,
);

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("TELEGRAM_ENABLED", "true");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:test-token");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "test_crm_bot");
    vi.stubEnv("APP_BASE_URL", "https://crm.example.com");
});
afterEach(() => vi.unstubAllEnvs());

describe("TelegramService linking", () => {
    it("returns a deep link and stores only the token hash", async () => {
        const { url } = await service.createLink(owner);

        const token = new URL(url).searchParams.get("start") ?? "";
        expect(url).toContain("https://t.me/test_crm_bot?start=");
        expect(token).toMatch(/^[\w-]{43}$/);
        expect(repository.saveLinkToken).toHaveBeenCalledWith(
            owner,
            expect.stringMatching(/^[a-f0-9]{64}$/),
            expect.any(Date),
        );
        expect(repository.saveLinkToken.mock.calls[0]?.[1]).not.toBe(token);
    });

    it("rejects linking when Telegram is disabled", async () => {
        vi.stubEnv("TELEGRAM_ENABLED", "false");
        await expect(service.createLink(owner)).rejects.toMatchObject({ status: 409 });
    });

    it("does not register the channel when disabled", () => {
        vi.stubEnv("TELEGRAM_ENABLED", "false");
        service.registerChannel();
        expect(notifications.registerChannel).not.toHaveBeenCalled();
    });

    it.each([
        [true, "підключено"],
        [false, "недійсне"],
    ])("replies to /start <token> (valid: %s)", async (valid, reply) => {
        repository.connect.mockResolvedValue(valid);

        await service.handleUpdate({
            update_id: 1,
            message: { text: "/start abc_123", chat: { id: 42, type: "private" } },
        });

        expect(repository.connect).toHaveBeenCalledWith(
            expect.stringMatching(/^[a-f0-9]{64}$/),
            "42",
            expect.any(Date),
        );
        expect(bot.sendMessage).toHaveBeenCalledWith("42", expect.stringContaining(reply));
    });

    it("explains how to connect on a message without a token", async () => {
        await service.handleUpdate({
            update_id: 1,
            message: { text: "/start", chat: { id: 42, type: "private" } },
        });

        expect(repository.connect).not.toHaveBeenCalled();
        expect(bot.sendMessage).toHaveBeenCalledOnce();
    });

    it("ignores group chats", async () => {
        await service.handleUpdate({
            update_id: 1,
            message: { text: "/start abc", chat: { id: -42, type: "group" } },
        });

        expect(repository.connect).not.toHaveBeenCalled();
        expect(bot.sendMessage).not.toHaveBeenCalled();
    });
});

describe("TelegramService delivery", () => {
    beforeEach(() => {
        notifications.claimDeliveries.mockResolvedValue([
            { claim, channel: "telegram", notification, recipient: { accountId: "account-1" } },
        ]);
        repository.findChatId.mockResolvedValue("42");
    });

    it("sends the message and marks the delivery sent", async () => {
        await expect(service.deliverPending()).resolves.toBe(1);

        expect(repository.findChatId).toHaveBeenCalledWith("company-1", "account-1");
        expect(bot.sendMessage).toHaveBeenCalledWith(
            "42",
            "New project\n\nYou were added to CRM\n\nhttps://crm.example.com/projects/1",
        );
        expect(notifications.markDeliverySent).toHaveBeenCalledWith(claim);
    });

    it("fails without retry when the recipient is not connected", async () => {
        repository.findChatId.mockResolvedValue(null);

        await service.deliverPending();

        expect(bot.sendMessage).not.toHaveBeenCalled();
        expect(notifications.markDeliveryFailed).toHaveBeenCalledWith(
            claim,
            expect.stringContaining("not connected"),
            false,
        );
    });

    it("removes the connection when the bot is blocked", async () => {
        bot.sendMessage.mockRejectedValue(new TelegramApiError(403));

        await service.deliverPending();

        expect(repository.deleteChat).toHaveBeenCalledWith("company-1", "account-1", "42");
        expect(notifications.markDeliveryFailed).toHaveBeenCalledWith(
            claim,
            expect.stringContaining("blocked"),
            false,
        );
    });

    it.each([
        [400, false],
        [429, true],
        [500, true],
        [null, true],
    ])("on error %s sets retryable=%s", async (status, retryable) => {
        bot.sendMessage.mockRejectedValue(new TelegramApiError(status));

        await service.deliverPending();

        expect(notifications.markDeliveryFailed).toHaveBeenCalledWith(
            claim,
            expect.any(String),
            retryable,
        );
        expect(notifications.markDeliverySent).not.toHaveBeenCalled();
    });
});

describe("formatTelegramMessage", () => {
    it("hides the text of a type that is not allow-listed", () => {
        const text = formatTelegramMessage(
            { ...notification, type: "salary.changed", body: "New salary 5000" },
            null,
        );
        expect(text).not.toContain("5000");
    });

    it("omits the link without a base URL", () => {
        expect(formatTelegramMessage(notification, null)).toBe(
            "New project\n\nYou were added to CRM",
        );
    });
});
