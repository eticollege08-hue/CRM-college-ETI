import { beforeEach, describe, expect, it, vi } from "vitest";

import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { homeRepository } from "../../src/modules/auth-ssr/home.repository.js";
import { eventService } from "../../src/modules/events/event.service.js";
import { leaveBalanceService } from "../../src/modules/leave-balances/leave-balance.service.js";
import { leaveRequestService } from "../../src/modules/leave-requests/leave-request.service.js";
import { timeTypeService } from "../../src/modules/time-types/time-type.service.js";
import { userAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("../../src/modules/events/event.service.js", () => ({
    eventService: { getParticipantEventsToday: vi.fn() },
}));
vi.mock("../../src/modules/leave-balances/leave-balance.service.js", () => ({
    leaveBalanceService: { getBalances: vi.fn(), getTransactions: vi.fn() },
}));
vi.mock("../../src/modules/leave-requests/leave-request.service.js", () => ({
    leaveRequestService: { list: vi.fn() },
}));
vi.mock("../../src/modules/time-types/time-type.service.js", () => ({
    timeTypeService: { getAll: vi.fn() },
}));
vi.mock("../../src/modules/user-accounts/user-account.service.js", () => ({
    userAccountService: { getProfileById: vi.fn() },
}));

vi.mock("../../src/modules/auth-ssr/home.repository.js", () => ({
    homeRepository: {
        leaveReviewCount: vi.fn().mockResolvedValue(0),
        overview: vi.fn().mockResolvedValue({
            employees: 2,
            projects: 1,
            unread: 0,
            activity: [],
            deadlines: [{ id: "p", title: "Test", deadline: new Date("2000-01-01") }],
        }),
    },
}));

function mockEmptyLeave() {
    vi.mocked(leaveBalanceService.getBalances).mockResolvedValue([]);
    vi.mocked(leaveRequestService.list).mockResolvedValue({
        leaveRequests: [],
        hasNext: false,
        page: 1,
        limit: 100,
    });
    vi.mocked(leaveBalanceService.getTransactions).mockResolvedValue({
        transactions: [],
        hasNext: false,
        page: 1,
        limit: 10,
    });
    vi.mocked(timeTypeService.getAll).mockResolvedValue([]);
}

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
        mockEmptyLeave();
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
            role: "WORKER",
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
            vacation: { types: [], selected: null },
            leaveReviewCount: 0,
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
            role: "WORKER",
        });

        expect(pageData.todayEvents).toEqual([]);
        expect(homeRepository.leaveReviewCount).toHaveBeenCalledExactlyOnceWith("company-id", {
            employeeId: "employee-id",
            role: "WORKER",
        });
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

describe("authPageService leave bank", () => {
    it("reads only the signed-in employee's balances, requests and first history page", async () => {
        const actor = { userId: "account-id", role: "WORKER" as const, companyId: "company-id" };
        vi.mocked(leaveBalanceService.getBalances).mockResolvedValue([]);
        vi.mocked(leaveRequestService.list).mockResolvedValue({
            leaveRequests: [],
            hasNext: false,
            page: 1,
            limit: 100,
        });
        vi.mocked(leaveBalanceService.getTransactions).mockResolvedValue({
            transactions: [],
            hasNext: false,
            page: 1,
            limit: 10,
        });
        vi.mocked(timeTypeService.getAll).mockResolvedValue([]);

        const leaveBank = await authPageService.getLeaveBankData(actor, "employee-id");

        expect(leaveBalanceService.getBalances).toHaveBeenCalledExactlyOnceWith(actor);
        expect(leaveRequestService.list).toHaveBeenCalledExactlyOnceWith(actor, {
            employeeId: "employee-id",
            page: 1,
            limit: 100,
        });
        expect(leaveBalanceService.getTransactions).toHaveBeenCalledExactlyOnceWith(actor, {
            page: 1,
            limit: 10,
        });
        expect(timeTypeService.getAll).toHaveBeenCalledExactlyOnceWith("company-id");
        expect(leaveBank).toMatchObject({ banks: [], requests: [], activeRequestCount: 0 });
    });
});
