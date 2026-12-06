import { describe, it, expect, vi } from "vitest";
import { NotificationsRepository } from "../../src/modules/notifications/notifications.repository.js";
import type { PrismaClient } from "@prisma/client";
const recipient = { companyId: "company", recipientAccountId: "user" };
describe("notification inbox queries", () => {
    const setup = () => {
        const notification = {
            count: vi.fn(),
            updateMany: vi.fn(),
            findUniqueOrThrow: vi.fn(),
            findMany: vi.fn(),
            upsert: vi.fn(),
        };
        return {
            notification,
            repo: new NotificationsRepository({ notification } as unknown as PrismaClient),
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
    it("keeps read state when seeding the same example again", async () => {
        const { repo, notification } = setup();
        await repo.create({ ...recipient, deduplicationKey: "demo", title: "Hi", body: "Welcome" });
        expect(notification.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: {},
                where: {
                    companyId_recipientAccountId_deduplicationKey: {
                        ...recipient,
                        deduplicationKey: "demo",
                    },
                },
            }),
        );
    });
});
