import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

import {
    EmailNotificationsService,
    formatNotificationEmail,
} from "../../src/modules/email-notifications/email-notifications.service.js";
import { EmailSendError } from "../../src/services/email-sender.service.js";

import type { EmailNotificationsRepository } from "../../src/modules/email-notifications/email-notifications.repository.js";
import type { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import type { EmailSenderService } from "../../src/services/email-sender.service.js";

const owner = { companyId: "company-1", userAccountId: "account-1" };
const claim = { id: "delivery-1", attempt: 1 };
const notification = {
    companyId: "company-1",
    type: "project.member_added",
    title: "New project",
    body: "You were added to CRM",
    targetPath: "/projects/1",
};

const repository = { find: vi.fn(), setSubscribed: vi.fn() };
const sender = { send: vi.fn() };
const notifications = {
    registerChannel: vi.fn(),
    claimDeliveries: vi.fn(),
    markDeliverySent: vi.fn(),
    markDeliveryFailed: vi.fn(),
};
const service = new EmailNotificationsService(
    repository as unknown as EmailNotificationsRepository,
    sender as unknown as EmailSenderService,
    notifications as unknown as NotificationsService,
);

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("EMAIL_ENABLED", "true");
    vi.stubEnv("SMTP_HOST", "smtp.example.test");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "crm@example.test");
    vi.stubEnv("SMTP_PASSWORD", "test-password");
    vi.stubEnv("APP_BASE_URL", "https://crm.example.com");
    repository.find.mockResolvedValue({
        email: "user@example.test",
        emailNotificationsEnabled: true,
    });
    repository.setSubscribed.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.unstubAllEnvs());

describe("EmailNotificationsService settings", () => {
    it("stores the subscription for the own account", async () => {
        await service.setSubscribed(owner, true);
        expect(repository.setSubscribed).toHaveBeenCalledWith(owner, true);
    });

    it("rejects subscribing when email is disabled", async () => {
        vi.stubEnv("EMAIL_ENABLED", "false");
        await expect(service.setSubscribed(owner, true)).rejects.toMatchObject({ status: 409 });
    });

    it("allows unsubscribing when email is disabled", async () => {
        vi.stubEnv("EMAIL_ENABLED", "false");
        await service.setSubscribed(owner, false);
        expect(repository.setSubscribed).toHaveBeenCalledWith(owner, false);
    });

    it("answers 404 for a missing account", async () => {
        repository.find.mockResolvedValue(null);
        await expect(service.status(owner)).rejects.toMatchObject({ status: 404 });
    });

    it("does not register the channel when disabled", () => {
        vi.stubEnv("EMAIL_ENABLED", "false");
        service.registerChannel();
        expect(notifications.registerChannel).not.toHaveBeenCalled();
    });
});

describe("EmailNotificationsService delivery", () => {
    beforeEach(() => {
        notifications.claimDeliveries.mockResolvedValue([
            { claim, channel: "email", notification, recipient: { accountId: "account-1" } },
        ]);
    });

    it("sends to the current login email and marks the delivery sent", async () => {
        await expect(service.deliverPending()).resolves.toBe(1);

        expect(sender.send).toHaveBeenCalledWith({
            to: "user@example.test",
            subject: "New project",
            text: "You were added to CRM\n\nhttps://crm.example.com/projects/1",
        });
        expect(notifications.markDeliverySent).toHaveBeenCalledWith(claim);
    });

    it("sends nothing to a recipient who has not opted in", async () => {
        repository.find.mockResolvedValue({
            email: "user@example.test",
            emailNotificationsEnabled: false,
        });

        await service.deliverPending();

        expect(sender.send).not.toHaveBeenCalled();
        expect(notifications.markDeliveryFailed).toHaveBeenCalledWith(
            claim,
            expect.stringContaining("not enabled"),
            false,
        );
    });

    it.each([
        [550, false],
        [535, true],
        [421, true],
        [null, true],
    ])("on SMTP code %s sets retryable=%s", async (code, retryable) => {
        sender.send.mockRejectedValue(new EmailSendError(code));

        await service.deliverPending();

        expect(notifications.markDeliveryFailed).toHaveBeenCalledWith(
            claim,
            expect.any(String),
            retryable,
        );
        expect(notifications.markDeliverySent).not.toHaveBeenCalled();
    });
});

describe("formatNotificationEmail", () => {
    it("hides subject and text of a type that is not allow-listed", () => {
        const email = formatNotificationEmail(
            { ...notification, type: "salary.changed", title: "Salary 5000", body: "5000" },
            null,
        );
        expect(JSON.stringify(email)).not.toContain("5000");
    });
});
