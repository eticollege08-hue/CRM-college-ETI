import { setTimeout as sleep } from "node:timers/promises";

import { getEmailConfig } from "#config/email.config.js";

import { EMAIL_WORKER } from "./email-notifications.constants.js";
import { emailNotificationsService } from "./email-notifications.service.js";

async function deliveryLoop() {
    for (;;) {
        try {
            if ((await emailNotificationsService.deliverPending()) === 0) {
                await sleep(EMAIL_WORKER.IDLE_MS);
            }
        } catch {
            console.error("Email delivery failed; retrying.");
            await sleep(EMAIL_WORKER.ERROR_BACKOFF_MS);
        }
    }
}

export function startEmailWorker() {
    if (getEmailConfig().enabled) void deliveryLoop();
}
