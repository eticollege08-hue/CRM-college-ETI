import { beforeEach, describe, expect, it, vi } from "vitest";

import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { eventService } from "../../src/modules/events/event.service.js";
import { userAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("../../src/modules/events/event.service.js", () => ({
    eventService: { getParticipantEventsToday: vi.fn() },
}));
vi.mock("../../src/modules/user-accounts/user-account.service.js", () => ({
    userAccountService: { getProfileById: vi.fn() },
}));

vi.mock("../../src/modules/auth-ssr/home.repository.js", () => ({
    homeRepository: {
        overview: vi.fn().mockResolvedValue({
            employees: 2,
            projects: 1,
            unread: 0,
            activity: [],
            deadlines: [{ id: "p", title: "Test", deadline: new Date("2000-01-01") }],
        }),
    },
}));

const profile = {
    email: "employee@example.com",
    roleKey: "WORKER" as const,
    employee: {
        id: "employee-id",
        imageId: null,
        fullName: "Alex Employee",
        position: "Employee",
        phoneNumber: null,
        slack: null,
        telegram: null,
        viber: null,
        whatsapp: null,
        discord: null,
    },
};

describe("authPageService home page data", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(userAccountService.getProfileById).mockResolvedValue(profile);
    });

    it("returns today's events attached to the authenticated employee and standard page data", async () => {
        const startsAt = new Date("2026-11-10T09:30:00.000Z");
        const endsAt = new Date("2026-11-10T10:30:00.000Z");
        vi.mocked(eventService.getParticipantEventsToday).mockResolvedValue([
            { title: "Daily meeting", startsAt, endsAt },
        ]);

        const pageData = await authPageService.getHomePageData({
            userId: "account-id",
            companyId: "company-id",
        });

        expect(eventService.getParticipantEventsToday).toHaveBeenCalledExactlyOnceWith(
            "employee-id",
            "company-id",
            expect.any(Date),
        );
        expect(pageData).toMatchObject({
            css: "home",
            js: "",
            activePage: "home",
            hideBrand: true,
            counts: { All: 1, Overdue: 1, Current: 0, Urgent: 0 },
            profile: { employee: { id: "employee-id" } },
            todayEvents: [
                {
                    name: "Daily meeting",
                    startTime: startsAt.toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                    }),
                    endTime: endsAt.toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                    }),
                },
            ],
        });
    });

    it("renders an empty events list when the employee has no events today", async () => {
        vi.mocked(eventService.getParticipantEventsToday).mockResolvedValue([]);

        const pageData = await authPageService.getHomePageData({
            userId: "account-id",
            companyId: "company-id",
        });

        expect(pageData.todayEvents).toEqual([]);
    });

    it("provides the standard page data and an empty list for the design preview", async () => {
        const pageData = await authPageService.getHomePageData();

        expect(pageData).toMatchObject({ css: "home", js: "", activePage: "home" });
        expect(pageData.todayEvents).toEqual([]);
        expect(userAccountService.getProfileById).not.toHaveBeenCalled();
        expect(eventService.getParticipantEventsToday).not.toHaveBeenCalled();
    });
});

describe("authPageService login page", () => {
    it("explains why a guest was sent to sign in", async () => {
        expect((await authPageService.getLoginPageData()).notice).toBeUndefined();
        expect(await authPageService.getLoginPageData({ next: "/calendar" })).toMatchObject({
            next: "/calendar",
            notice: "Please sign in to continue.",
        });
        expect(
            (await authPageService.getLoginPageData({ next: "/calendar", reason: "expired" }))
                .notice,
        ).toBe("Your session has expired. Please sign in again.");
    });
});
