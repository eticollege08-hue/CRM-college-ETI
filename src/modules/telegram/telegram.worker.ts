import { setTimeout as sleep } from "node:timers/promises";

import { getTelegramConfig } from "#config/telegram.config.js";
import { telegramBotService } from "#services/telegram-bot.service.js";

import { TELEGRAM_WORKER } from "./telegram.constants.js";
import { telegramService } from "./telegram.service.js";

async function receiveLoop() {
    let offset = 0;
    for (;;) {
        try {
            const updates = await telegramBotService.getUpdates(
                offset,
                TELEGRAM_WORKER.POLL_WAIT_SECONDS,
            );
            for (const update of updates) {
                await telegramService.handleUpdate(update);
                offset = update.update_id + 1;
            }
        } catch {
            console.error("Telegram updates polling failed; retrying.");
            await sleep(TELEGRAM_WORKER.ERROR_BACKOFF_MS);
        }
    }
}

async function deliveryLoop() {
    for (;;) {
        try {
            if ((await telegramService.deliverPending()) === 0)
                await sleep(TELEGRAM_WORKER.IDLE_MS);
        } catch {
            console.error("Telegram delivery failed; retrying.");
            await sleep(TELEGRAM_WORKER.ERROR_BACKOFF_MS);
        }
    }
}

// Long polling needs no public URL, but Telegram allows one poller per bot token:
// run it in a single app instance.
export function startTelegramWorker() {
    if (!getTelegramConfig().enabled) return;
    void receiveLoop();
    void deliveryLoop();
}
