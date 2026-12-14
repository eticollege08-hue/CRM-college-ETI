import { afterEach, describe, expect, it, vi } from "vitest";

import { salaryPageController } from "../../src/modules/salary-ssr/salary-ssr.controller.js";
import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { salaryPageService } from "../../src/modules/salary-ssr/salary-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: { getProfilePageData: vi.fn() },
}));
vi.mock("../../src/modules/salary-ssr/salary-ssr.service.js", () => ({
    salaryPageService: { getPageData: vi.fn() },
}));

const profileData = { css: "profile", js: "profile", activePage: "profile" } as unknown as Awaited<
    ReturnType<typeof authPageService.getProfilePageData>
>;
const salaryData = { transactions: [] } as unknown as ReturnType<
    typeof salaryPageService.getPageData
>;

const run = async (query: Record<string, unknown>) => {
    vi.mocked(authPageService.getProfilePageData).mockResolvedValue(profileData);
    vi.mocked(salaryPageService.getPageData).mockReturnValue(salaryData);
    const req = { user: { userId: "account" }, query } as unknown as Request;
    const res = { setHeader: vi.fn(), render: vi.fn(), redirect: vi.fn() };
    await salaryPageController.salary(req, res as unknown as Response);
    return res;
};

describe("salaryPageController", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders the salary page with a validated range and page", async () => {
        const res = await run({ from: "2026-01-01", to: "2026-03-31", page: "2" });

        expect(salaryPageService.getPageData).toHaveBeenCalledExactlyOnceWith("account", {
            from: "2026-01-01",
            to: "2026-03-31",
            page: 2,
        });
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.render).toHaveBeenCalledWith("pages/salary", {
            ...profileData,
            ...salaryData,
            css: "salary",
            js: "salary",
            activePage: "salary",
            hideBrand: true,
        });
    });

    it("falls back to defaults for malformed query values", async () => {
        await run({ from: "yesterday", to: "2026-02-30", page: "-3" });

        expect(salaryPageService.getPageData).toHaveBeenCalledExactlyOnceWith("account", {
            from: undefined,
            to: undefined,
            page: 1,
        });
    });

    it("redirects to login when the authenticated account is missing", async () => {
        const res = { redirect: vi.fn(), render: vi.fn(), setHeader: vi.fn() };

        await salaryPageController.salary({ query: {} } as Request, res as unknown as Response);

        expect(res.redirect).toHaveBeenCalledWith("/login");
        expect(res.render).not.toHaveBeenCalled();
    });
});
