import { describe, expect, it, vi } from "vitest";

import { NOTIFICATION_DELIVERY } from "../../src/modules/notifications/notifications.constants.js";
import { NotificationsRepository } from "../../src/modules/notifications/notifications.repository.js";
import {
    notificationInputSchema,
    notificationPageSchema,
} from "../../src/modules/notifications/notifications.schema.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";

import type { Prisma } from "@prisma/client";

const COMPANY = "550e8400-e29b-41d4-a716-446655440000";
const ALICE = "550e8400-e29b-41d4-a716-446655440001";
const BOB = "550e8400-e29b-41d4-a716-446655440002";
const CAROL = "550e8400-e29b-41d4-a716-446655440003";

const input = {
    companyId: COMPANY,
    recipientAccountIds: [ALICE],
    type: "system.message" as const,
    payload: {},
    title: "Update",
    body: "Details",
};

function setup() {
    const repo = new NotificationsRepository({} as never);
    const tx = { kind: "tx" } as unknown as Prisma.TransactionClient;
    const own = { kind: "own" } as unknown as Prisma.TransactionClient;
    const transaction = vi
        .spyOn(repo, "transaction")
        .mockImplementation((operation) => operation(own) as never);
    const findActive = vi.spyOn(repo, "findActiveRecipientIds");
    const createMany = vi.spyOn(repo, "createMany");
    const createDeliveries = vi.spyOn(repo, "createDeliveries").mockResolvedValue();
    return {
        repo,
        tx,
        own,
        transaction,
        findActive,
        createMany,
        createDeliveries,
        service: new NotificationsService(repo),
    };
}

const row = (id: string, recipientAccountId: string) => ({
    id,
    companyId: COMPANY,
    recipientAccountId,
});

describe("notification input", () => {
    it("validates pagination and rejects attempts to choose another inbox", () => {
        expect(notificationPageSchema.parse({})).toEqual({ page: 1, limit: 25 });
        for (const q of [{ limit: 101 }, { page: 0 }, { recipientAccountId: "other" }])
            expect(notificationPageSchema.safeParse(q).success).toBe(false);
    });

    it("accepts internal paths independently of resource existence", () => {
        expect(
            notificationInputSchema.safeParse({ ...input, targetPath: "/removed/item" }).success,
        ).toBe(true);
        for (const targetPath of ["https://other.test", "//other.test", "javascript:alert(1)"])
            expect(notificationInputSchema.safeParse({ ...input, targetPath }).success).toBe(false);
    });

    it("validates the payload against the schema of its type", () => {
        expect(notificationInputSchema.safeParse({ ...input, type: "unknown.type" }).success).toBe(
            false,
        );
        expect(
            notificationInputSchema.safeParse({ ...input, payload: { extra: true } }).success,
        ).toBe(false);
        expect(notificationInputSchema.parse({ ...input, payload: undefined }).payload).toEqual({});
    });

    it("removes repeated recipients", () => {
        const parsed = notificationInputSchema.parse({
            ...input,
            recipientAccountIds: [ALICE, ALICE, BOB],
        });
        expect(parsed.recipientAccountIds).toEqual([ALICE, BOB]);
    });
});

describe("notificationsService.notify", () => {
    it("stores notifications only for active recipients and reports the others", async () => {
        const { service, findActive, createMany } = setup();
        findActive.mockResolvedValue([ALICE, BOB]);
        createMany.mockResolvedValue([row("n1", ALICE), row("n2", BOB)]);

        const result = await service.notify({
            ...input,
            recipientAccountIds: [ALICE, BOB, CAROL],
        });

        expect(createMany).toHaveBeenCalledWith(
            expect.objectContaining({ type: "system.message" }),
            [ALICE, BOB],
            expect.anything(),
        );
        expect(result).toEqual({
            created: [
                { notificationId: "n1", recipientAccountId: ALICE },
                { notificationId: "n2", recipientAccountId: BOB },
            ],
            duplicateRecipientIds: [],
            skippedRecipientIds: [CAROL],
        });
    });

    it("reports recipients already notified under the deduplication key", async () => {
        const { service, findActive, createMany } = setup();
        findActive.mockResolvedValue([ALICE, BOB]);
        createMany.mockResolvedValue([row("n2", BOB)]);

        const result = await service.notify({
            ...input,
            recipientAccountIds: [ALICE, BOB],
            deduplicationKey: "event-1",
        });

        expect(result.duplicateRecipientIds).toEqual([ALICE]);
        expect(result.created).toEqual([{ notificationId: "n2", recipientAccountId: BOB }]);
    });

    it("writes inside the caller's transaction when one is given", async () => {
        const { service, tx, transaction, findActive, createMany } = setup();
        findActive.mockResolvedValue([ALICE]);
        createMany.mockResolvedValue([row("n1", ALICE)]);

        await service.notify(input, tx);

        expect(transaction).not.toHaveBeenCalled();
        expect(findActive).toHaveBeenCalledWith(COMPANY, [ALICE], tx);
        expect(createMany).toHaveBeenCalledWith(expect.anything(), [ALICE], tx);
    });

    it("opens its own transaction otherwise", async () => {
        const { service, own, transaction, findActive, createMany } = setup();
        findActive.mockResolvedValue([ALICE]);
        createMany.mockResolvedValue([row("n1", ALICE)]);

        await service.notify(input);

        expect(transaction).toHaveBeenCalledOnce();
        expect(createMany).toHaveBeenCalledWith(expect.anything(), [ALICE], own);
    });

    it("queues deliveries for registered channels and skips writes without recipients", async () => {
        const { service, findActive, createMany, createDeliveries } = setup();
        service.registerChannel("email");
        service.registerChannel("telegram");
        findActive.mockResolvedValueOnce([ALICE]).mockResolvedValueOnce([]);
        createMany.mockResolvedValue([row("n1", ALICE)]);

        await service.notify(input);
        expect(createDeliveries).toHaveBeenLastCalledWith(
            [row("n1", ALICE)],
            ["email", "telegram"],
            expect.anything(),
        );

        const result = await service.notify(input);
        expect(createMany).toHaveBeenCalledOnce();
        expect(result.skippedRecipientIds).toEqual([ALICE]);
    });

    it("rejects invalid channel names", () => {
        const { service } = setup();
        for (const channel of ["", "Email", "e", "with space"])
            expect(() => service.registerChannel(channel)).toThrow();
    });
});

describe("notificationsService deliveries", () => {
    const delivery = (id: string, active = true, deletedAt: Date | null = null) => ({
        id,
        channel: "email",
        attempts: 1,
        notification: {
            id: "n-" + id,
            companyId: COMPANY,
            type: "system.message",
            payload: {},
            title: "Update",
            body: "Details",
            targetPath: null,
            createdAt: new Date(),
            recipient: {
                id: ALICE,
                email: "alice@example.com",
                isActive: active,
                company: { deletedAt },
                employee: {
                    fullName: "Alice",
                    phoneNumber: null,
                    slack: null,
                    telegram: "@alice",
                    viber: null,
                    whatsapp: null,
                    discord: null,
                },
            },
        },
    });

    it("hands active deliveries to the driver and skips inactive recipients", async () => {
        const { repo, service } = setup();
        vi.spyOn(repo, "failExpiredLeases").mockResolvedValue({ count: 0 });
        const claim = vi.spyOn(repo, "claim").mockResolvedValue(["a", "b", "c"]);
        vi.spyOn(repo, "findDeliveries").mockResolvedValue([
            delivery("a"),
            delivery("b", false),
            delivery("c", true, new Date()),
        ]);
        const markSkipped = vi.spyOn(repo, "markSkipped").mockResolvedValue({ count: 2 });

        const claimed = await service.claimDeliveries("email", 1000);

        expect(claim).toHaveBeenCalledWith("email", NOTIFICATION_DELIVERY.MAX_CLAIM_BATCH);
        expect(markSkipped).toHaveBeenCalledWith(
            ["b", "c"],
            NOTIFICATION_DELIVERY.RECIPIENT_INACTIVE_ERROR,
        );
        expect(claimed).toHaveLength(1);
        expect(claimed[0]).toMatchObject({
            claim: { id: "a", attempt: 1 },
            channel: "email",
            notification: { id: "n-a", type: "system.message" },
            recipient: { accountId: ALICE, email: "alice@example.com", telegram: "@alice" },
        });
    });

    it("returns nothing without touching details when the queue is empty", async () => {
        const { repo, service } = setup();
        vi.spyOn(repo, "failExpiredLeases").mockResolvedValue({ count: 0 });
        vi.spyOn(repo, "claim").mockResolvedValue([]);
        const findDeliveries = vi.spyOn(repo, "findDeliveries");

        expect(await service.claimDeliveries("email")).toEqual([]);
        expect(findDeliveries).not.toHaveBeenCalled();
    });

    it("retries failures with exponential backoff and gives up after the last attempt", async () => {
        const { repo, service } = setup();
        const retryLater = vi.spyOn(repo, "retryLater").mockResolvedValue({ count: 1 });
        const markFailed = vi.spyOn(repo, "markFailed").mockResolvedValue({ count: 1 });
        vi.useFakeTimers({ now: new Date("2026-12-07T10:00:00Z") });

        try {
            await service.markDeliveryFailed({ id: "a", attempt: 3 }, "timeout");
            expect(retryLater).toHaveBeenCalledWith(
                { id: "a", attempt: 3 },
                new Date("2026-12-07T10:04:00Z"),
                "timeout",
            );

            await service.markDeliveryFailed(
                { id: "a", attempt: NOTIFICATION_DELIVERY.MAX_ATTEMPTS },
                "timeout",
            );
            await service.markDeliveryFailed({ id: "b", attempt: 1 }, "x".repeat(900), false);
            expect(markFailed).toHaveBeenCalledTimes(2);
            expect(markFailed.mock.calls[1][1]).toHaveLength(
                NOTIFICATION_DELIVERY.LAST_ERROR_MAX_LENGTH,
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it("reports a lost claim instead of overwriting a newer one", async () => {
        const { repo, service } = setup();
        vi.spyOn(repo, "markSent").mockResolvedValue({ count: 0 });

        expect(await service.markDeliverySent({ id: "a", attempt: 1 })).toBe(false);
    });
});

describe("notificationsService inbox", () => {
    it("returns only the requested page with a next page indicator", async () => {
        const { repo, service } = setup();
        const item = {
            id: "a",
            type: "system.message",
            title: "Notice",
            body: "Text",
            createdAt: new Date(),
            readAt: null,
            targetPath: "/missing",
        };
        vi.spyOn(repo, "list").mockResolvedValue([item, { ...item, id: "b" }]);

        expect(
            await service.list(
                { companyId: COMPANY, recipientAccountId: ALICE },
                { page: 1, limit: 1 },
            ),
        ).toEqual({ notifications: [item], hasNext: true, page: 1, limit: 1 });
    });
});
