import { afterEach, describe, expect, it, vi } from "vitest";

import { TelegramBotService } from "../../src/services/telegram-bot.service.js";

function bot(response: () => Promise<Response>) {
    vi.stubEnv("TELEGRAM_ENABLED", "true");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:secret-token");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "test_crm_bot");
    return new TelegramBotService(vi.fn(response));
}

afterEach(() => vi.unstubAllEnvs());

describe("TelegramBotService", () => {
    it("parses updates", async () => {
        const service = bot(async () =>
            Response.json({
                ok: true,
                result: [
                    { update_id: 7, message: { text: "hi", chat: { id: 1, type: "private" } } },
                ],
            }),
        );
        await expect(service.getUpdates(0, 0)).resolves.toHaveLength(1);
    });

    it("reports the Telegram error code without provider details", async () => {
        const service = bot(async () =>
            Response.json(
                { ok: false, error_code: 403, description: "bot was blocked" },
                { status: 403 },
            ),
        );
        await expect(service.sendMessage("1", "hi")).rejects.toMatchObject({
            status: 403,
            message: "Telegram responded with 403.",
        });
    });

    it("does not leak the token from a network error", async () => {
        const service = bot(async () => {
            throw new Error("fetch failed for https://api.telegram.org/bot123:secret-token");
        });
        await expect(service.sendMessage("1", "hi")).rejects.toMatchObject({
            status: null,
            message: "Telegram request failed.",
        });
    });
});
