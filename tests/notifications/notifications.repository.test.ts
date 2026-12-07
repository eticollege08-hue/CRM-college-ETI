import { describe, expect, it, vi } from "vitest";

import { NotificationsRepository } from "../../src/modules/notifications/notifications.repository.js";

import type { PrismaClient } from "@prisma/client";

const recipient = { companyId: "company", recipientAccountId: "user" };

describe("notification repository", () => {
    const setup = () => {
        const notification = {
            count: vi.fn(),
            updateMany: vi.fn(),
            findUniqueOrThrow: vi.fn(),
            findMany: vi.fn(),
            createManyAndReturn: vi.fn(),
        };
        const notificationDelivery = { createMany: vi.fn(), updateMany: vi.fn() };
        const userAccount = { findMany: vi.fn() };
        const $queryRaw = vi.fn();
        const db = { notification, notificationDelivery, userAccount, $queryRaw };
        return {
            ...db,
            repo: new NotificationsRepository(db as unknown as PrismaClient),
        };
    };

    it("limits list and unread count to the same recipient", async () => {
        const { repo, notification } = setup();
        await repo.list(recipient, { page: 2, limit: 25 });
        await repo.unreadCount(recipient);
        expect(notification.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: recipient,
                skip: 25,
                take: 26,
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            }),
        );
        expect(notification.count).toHaveBeenCalledWith({ where: { ...recipient, readAt: null } });
    });

    it("only marks unread rows belonging to the user and tenant", async () => {
        const { repo, notification } = setup();
        await repo.markAllRead(recipient);
        await repo.markRead(recipient, "id");
        expect(notification.updateMany.mock.calls.map(([args]) => args.where)).toEqual([
            { ...recipient, readAt: null },
            { ...recipient, id: "id", readAt: null },
        ]);
        expect(notification.findUniqueOrThrow).toHaveBeenCalledWith(
            expect.objectContaining({ where: { ...recipient, id: "id" } }),
        );
    });

    it("looks up only active accounts of a live company", async () => {
        const { repo, userAccount } = setup();
        userAccount.findMany.mockResolvedValue([{ id: "a" }]);

        expect(await repo.findActiveRecipientIds("company", ["a", "b"])).toEqual(["a"]);
        expect(userAccount.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: "company",
                    id: { in: ["a", "b"] },
                    isActive: true,
                    company: { deletedAt: null },
                },
            }),
        );
    });

    it("skips duplicates instead of overwriting stored notifications", async () => {
        const { repo, notification } = setup();
        await repo.createMany(
            {
                companyId: "company",
                recipientAccountIds: ["a", "b"],
                type: "system.message",
                payload: {},
                title: "Hi",
                body: "Welcome",
                deduplicationKey: "demo",
            },
            ["a", "b"],
        );
        const [args] = notification.createManyAndReturn.mock.calls[0];
        expect(args.skipDuplicates).toBe(true);
        expect(
            args.data.map((row: { recipientAccountId: string }) => row.recipientAccountId),
        ).toEqual(["a", "b"]);
        expect(args.data[0]).not.toHaveProperty("recipientAccountIds");
    });

    it("queues one delivery per notification and channel, and nothing without channels", async () => {
        const { repo, notificationDelivery } = setup();
        const created = [
            { id: "n1", companyId: "company" },
            { id: "n2", companyId: "company" },
        ];
        await repo.createDeliveries(created, []);
        await repo.createDeliveries(created, ["email", "telegram"]);

        expect(notificationDelivery.createMany).toHaveBeenCalledOnce();
        expect(notificationDelivery.createMany.mock.calls[0][0].data).toHaveLength(4);
    });

    it("finishes a delivery only for the claim that holds it", async () => {
        const { repo, notificationDelivery } = setup();
        await repo.markSent({ id: "d", attempt: 2 });
        expect(notificationDelivery.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: "d", status: "PROCESSING", attempts: 2 } }),
        );
    });

    it("claims with a parameterised query", async () => {
        const { repo, $queryRaw } = setup();
        $queryRaw.mockResolvedValue([{ id: "d1" }]);

        expect(await repo.claim("email", 10)).toEqual(["d1"]);
        const [strings, ...values] = $queryRaw.mock.calls[0];
        expect(strings.join("?")).toContain("FOR UPDATE SKIP LOCKED");
        expect(values).toContain("email");
        expect(values).toContain(10);
    });
});
