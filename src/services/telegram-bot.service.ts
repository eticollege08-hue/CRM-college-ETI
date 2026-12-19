import { z } from "zod";

import { getTelegramConfig } from "#config/telegram.config.js";

const REQUEST_TIMEOUT_MS = 10_000;

const responseSchema = z.object({
    ok: z.boolean(),
    result: z.unknown().optional(),
    error_code: z.number().optional(),
});

const updatesSchema = z.array(
    z.object({
        update_id: z.number().int(),
        message: z
            .object({
                text: z.string().optional(),
                chat: z.object({ id: z.number().int(), type: z.string() }),
            })
            .optional(),
    }),
);

export type TelegramUpdate = z.infer<typeof updatesSchema>[number];

// Carries only the status code: request URLs contain the bot token, so neither they nor
// provider responses may reach logs or stored delivery errors.
export class TelegramApiError extends Error {
    constructor(readonly status: number | null) {
        super(status === null ? "Telegram request failed." : `Telegram responded with ${status}.`);
    }
}

export class TelegramBotService {
    constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}

    private async call(method: string, body: object, timeoutMs: number, signal?: AbortSignal) {
        const config = getTelegramConfig();
        if (!config.enabled) throw new TelegramApiError(null);

        const timeout = AbortSignal.timeout(timeoutMs);
        let status: number;
        let parsed;
        try {
            const response = await this.request(
                `https://api.telegram.org/bot${config.botToken}/${method}`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                },
            );
            status = response.status;
            parsed = responseSchema.safeParse(await response.json());
        } catch {
            throw new TelegramApiError(null);
        }
        if (!parsed.success || !parsed.data.ok) {
            throw new TelegramApiError(parsed.data?.error_code ?? status);
        }
        return parsed.data.result;
    }

    async sendMessage(chatId: string, text: string) {
        // No parse_mode: notification text is user-controlled and must stay plain text.
        await this.call(
            "sendMessage",
            { chat_id: chatId, text, link_preview_options: { is_disabled: true } },
            REQUEST_TIMEOUT_MS,
        );
    }

    async getUpdates(offset: number, waitSeconds: number, signal?: AbortSignal) {
        const result = await this.call(
            "getUpdates",
            { offset, timeout: waitSeconds, allowed_updates: ["message"] },
            waitSeconds * 1000 + REQUEST_TIMEOUT_MS,
            signal,
        );
        const updates = updatesSchema.safeParse(result);
        if (!updates.success) throw new TelegramApiError(null);
        return updates.data;
    }
}

export const telegramBotService = new TelegramBotService();
