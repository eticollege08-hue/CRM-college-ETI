import { getEmailConfig } from "#config/email.config.js";
import { API_MESSAGES } from "#constants/api-messages.constants.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { isExternalContentAllowed } from "#modules/notifications/notifications.constants.js";
import { notificationsService } from "#modules/notifications/notifications.service.js";
import { EmailSendError, emailSenderService } from "#services/email-sender.service.js";
import { ApiError } from "#utils/error.util.js";

import {
    EMAIL_CHANNEL,
    EMAIL_DELIVERY_ERRORS,
    EMAIL_MESSAGES,
    EMAIL_WORKER,
} from "./email-notifications.constants.js";
import { emailNotificationsRepository } from "./email-notifications.repository.js";

import type { NotificationsService } from "#modules/notifications/notifications.service.js";
import type { EmailSenderService } from "#services/email-sender.service.js";
import type { EmailNotificationsRepository } from "./email-notifications.repository.js";

type Owner = {
    companyId: string;
    userAccountId: string;
};

type Delivery = Awaited<ReturnType<NotificationsService["claimDeliveries"]>>[number];

export function formatNotificationEmail(
    notification: { type: string; title: string; body: string; targetPath: string | null },
    appBaseUrl: string | null,
) {
    const full = isExternalContentAllowed(notification.type);
    const body = full ? notification.body : EMAIL_MESSAGES.GENERIC_BODY;
    return {
        subject: full ? notification.title : EMAIL_MESSAGES.GENERIC_SUBJECT,
        text:
            appBaseUrl && notification.targetPath
                ? `${body}\n\n${appBaseUrl}${notification.targetPath}`
                : body,
    };
}

export class EmailNotificationsService {
    constructor(
        private readonly repository: EmailNotificationsRepository = emailNotificationsRepository,
        private readonly sender: EmailSenderService = emailSenderService,
        private readonly notifications: NotificationsService = notificationsService,
    ) {}

    // Every process that creates notifications must call this, otherwise nothing is queued.
    registerChannel() {
        if (getEmailConfig().enabled) this.notifications.registerChannel(EMAIL_CHANNEL);
    }

    async status(owner: Owner) {
        const account = await this.repository.find(owner);
        if (!account) throw new ApiError(HttpStatus.NOT_FOUND, API_MESSAGES.NOT_FOUND);
        return {
            enabled: getEmailConfig().enabled,
            subscribed: account.emailNotificationsEnabled,
            email: account.email,
        };
    }

    async setSubscribed(owner: Owner, subscribed: boolean) {
        // Unsubscribing must work even while the channel is switched off.
        if (subscribed && !getEmailConfig().enabled) {
            throw new ApiError(HttpStatus.CONFLICT, EMAIL_MESSAGES.DISABLED);
        }
        const { count } = await this.repository.setSubscribed(owner, subscribed);
        if (count !== 1) throw new ApiError(HttpStatus.NOT_FOUND, API_MESSAGES.NOT_FOUND);
        return this.status(owner);
    }

    // Returns the number of claimed deliveries, so the worker knows whether to wait.
    async deliverPending() {
        const config = getEmailConfig();
        if (!config.enabled) return 0;

        const deliveries = await this.notifications.claimDeliveries(
            EMAIL_CHANNEL,
            EMAIL_WORKER.BATCH_SIZE,
        );
        for (const delivery of deliveries) await this.deliver(delivery, config.appBaseUrl);
        return deliveries.length;
    }

    private async deliver({ claim, notification, recipient }: Delivery, appBaseUrl: string | null) {
        const account = await this.repository.find({
            companyId: notification.companyId,
            userAccountId: recipient.accountId,
        });
        if (!account?.emailNotificationsEnabled) {
            await this.notifications.markDeliveryFailed(
                claim,
                EMAIL_DELIVERY_ERRORS.NOT_SUBSCRIBED,
                false,
            );
            return;
        }

        try {
            await this.sender.send({
                to: account.email,
                ...formatNotificationEmail(notification, appBaseUrl),
            });
        } catch (error) {
            const failure = error instanceof EmailSendError ? error : new EmailSendError(null);
            await this.notifications.markDeliveryFailed(claim, failure.message, failure.retryable);
            return;
        }

        await this.notifications.markDeliverySent(claim);
    }
}

export const emailNotificationsService = new EmailNotificationsService();
