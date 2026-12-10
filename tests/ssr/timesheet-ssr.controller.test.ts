import { describe, expect, it, vi } from "vitest";

import { timesheetPageController } from "../../src/modules/timesheet-ssr/timesheet-ssr.controller.js";
import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { timesheetPageService } from "../../src/modules/timesheet-ssr/timesheet-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: { getProfilePageData: vi.fn() },
}));
vi.mock("../../src/modules/timesheet-ssr/timesheet-ssr.service.js", () => ({
    timesheetPageService: { getPageData: vi.fn() },
}));

describe("timesheetPageController", () => {
    it("renders the timesheet with the profile and the company's form options", async () => {
        const profileData = {
            css: "profile",
            js: "profile",
            activePage: "profile",
            hideBrand: true,
            profile: {
                email: "employee@example.com",
                roleKey: "WORKER" as const,
                initials: "E",
                employee: {
                    id: "employee",
                    imageId: null,
                    fullName: "Employee",
                    position: null,
                    phoneNumber: null,
                    slack: null,
                    telegram: null,
                    viber: null,
                    whatsapp: null,
                    discord: null,
                },
            },
        } as unknown as Awaited<ReturnType<typeof authPageService.getProfilePageData>>;
        const timesheetData = {
            employees: [{ id: "employee", fullName: "Employee", position: null }],
            projects: [{ id: "project", title: "CRM Platform" }],
        };
        vi.mocked(authPageService.getProfilePageData).mockResolvedValue(profileData);
        vi.mocked(timesheetPageService.getPageData).mockResolvedValue(timesheetData);
        const req = { user: { userId: "account", companyId: "company" } } as unknown as Request;
        const res = { setHeader: vi.fn(), render: vi.fn() };

        await timesheetPageController.timesheet(req, res as unknown as Response);

        expect(authPageService.getProfilePageData).toHaveBeenCalledExactlyOnceWith("account");
        expect(timesheetPageService.getPageData).toHaveBeenCalledExactlyOnceWith("company");
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.render).toHaveBeenCalledWith("pages/timesheet", {
            ...profileData,
            ...timesheetData,
            css: "timesheet",
            js: "timesheet",
            activePage: "calendar",
            hideBrand: true,
        });
    });

    it("redirects to login when the authenticated account is missing", async () => {
        const req = {} as Request;
        const res = { redirect: vi.fn(), render: vi.fn(), setHeader: vi.fn() };

        await timesheetPageController.timesheet(req, res as unknown as Response);

        expect(res.redirect).toHaveBeenCalledWith("/login");
        expect(authPageService.getProfilePageData).not.toHaveBeenCalled();
        expect(timesheetPageService.getPageData).not.toHaveBeenCalled();
        expect(res.render).not.toHaveBeenCalled();
    });
});
