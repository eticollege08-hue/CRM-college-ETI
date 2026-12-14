import { describe, expect, it, vi } from "vitest";

import { authPageController } from "../../src/modules/auth-ssr/auth-ssr.controller.js";
import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: {
        getHomePageData: vi.fn(),
        getLoginPageData: vi.fn(),
        getProfilePageData: vi.fn(),
        getLeaveBankData: vi.fn(),
    },
}));

describe("authPageController home page", () => {
    it("renders the home template with the authenticated user's page data", async () => {
        const payload = {
            css: "home",
            js: "",
            activePage: "home",
            hideBrand: true,
            todayEvents: [],
        };
        vi.mocked(authPageService.getHomePageData).mockResolvedValue(payload);
        const req = {
            user: { userId: "account-id", companyId: "company-id" },
        } as unknown as Request;
        const res = { render: vi.fn() } as unknown as Response;

        await authPageController.home(req, res);

        expect(authPageService.getHomePageData).toHaveBeenCalledExactlyOnceWith(req.user);
        expect(res.render).toHaveBeenCalledExactlyOnceWith("pages/home", payload);
    });
});

describe("authPageController login page", () => {
    it.each([
        [
            { next: "/calendar?month=2026-12", reason: "expired" },
            { next: "/calendar?month=2026-12", reason: "expired" },
        ],
        [{ next: "//evil.example" }, { next: undefined, reason: undefined }],
        [{ next: "https://evil.example" }, { next: undefined, reason: undefined }],
        [{ next: "/api/events" }, { next: undefined, reason: undefined }],
        [
            { next: "/login", reason: "other" },
            { next: undefined, reason: undefined },
        ],
    ])("passes only a safe return path and known reason for %j", async (query, expected) => {
        vi.mocked(authPageService.getLoginPageData).mockResolvedValue({ css: "login" } as never);
        const res = { render: vi.fn() } as unknown as Response;

        await authPageController.login({ query } as unknown as Request, res);

        expect(authPageService.getLoginPageData).toHaveBeenCalledWith(expected);
        expect(res.render).toHaveBeenCalledWith("pages/login", { css: "login" });
    });
});

describe("authPageController profile page", () => {
    it("renders the profile with the signed-in employee's leave bank", async () => {
        const user = { userId: "account-id", role: "WORKER", companyId: "company-id" };
        const pageData = { css: "profile", profile: { employee: { id: "employee-id" } } };
        const leaveBank = { banks: [], requests: [] };
        vi.mocked(authPageService.getProfilePageData).mockResolvedValue(pageData as never);
        vi.mocked(authPageService.getLeaveBankData).mockResolvedValue(leaveBank as never);
        const res = { render: vi.fn() } as unknown as Response;

        await authPageController.profile({ user } as unknown as Request, res);

        expect(authPageService.getLeaveBankData).toHaveBeenCalledExactlyOnceWith(
            user,
            "employee-id",
        );
        expect(res.render).toHaveBeenCalledExactlyOnceWith("pages/profile", {
            ...pageData,
            leaveBank,
        });
    });
});
