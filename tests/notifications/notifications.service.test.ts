import { describe, it, expect, vi } from "vitest";
import { NotificationsRepository } from "../../src/modules/notifications/notifications.repository.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import {
    notificationInputSchema,
    notificationPageSchema,
} from "../../src/modules/notifications/notifications.schema.js";
describe("notifications", () => {
    it("validates pagination and rejects attempts to choose another inbox", () => {
        expect(notificationPageSchema.parse({})).toEqual({ page: 1, limit: 25 });
        for (const q of [{ limit: 101 }, { page: 0 }, { recipientAccountId: "other" }])
            expect(notificationPageSchema.safeParse(q).success).toBe(false);
    });
    it("returns only the requested page with a next page indicator", async () => {
        const repo = new NotificationsRepository();
        const row = {
            id: "a",
            title: "Notice",
            body: "Text",
            createdAt: new Date(),
            readAt: null,
            targetPath: "/missing",
        };
        vi.spyOn(repo, "list").mockResolvedValue([row, { ...row, id: "b" }]);
        expect(
            await new NotificationsService(repo).list(
                { companyId: "c", recipientAccountId: "a" },
                { page: 1, limit: 1 },
            ),
        ).toEqual({ notifications: [row], hasNext: true, page: 1, limit: 1 });
    });
    it("accepts internal paths independently of resource existence", () => {
        const input = {
            companyId: "550e8400-e29b-41d4-a716-446655440000",
            recipientAccountId: "550e8400-e29b-41d4-a716-446655440001",
            title: "Update",
            body: "Details",
        };
        expect(
            notificationInputSchema.safeParse({ ...input, targetPath: "/removed/item" }).success,
        ).toBe(true);
        for (const targetPath of ["https://other.test", "//other.test", "javascript:alert(1)"])
            expect(notificationInputSchema.safeParse({ ...input, targetPath }).success).toBe(false);
    });
});
