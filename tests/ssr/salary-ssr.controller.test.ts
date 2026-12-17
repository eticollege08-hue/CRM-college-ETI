import { afterEach, describe, expect, it, vi } from "vitest";

import { salaryPageController } from "../../src/modules/salary-ssr/salary-ssr.controller.js";
import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { salaryPageService } from "../../src/modules/salary-ssr/salary-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: { getProfilePageData: vi.fn() },
}));
vi.mock("../../src/modules/salary-ssr/salary-ssr.service.js", () => ({
    salaryPageService: { getChangesList: vi.fn(), getHistory: vi.fn(), getYearlyTable: vi.fn() },
}));

const profileData = { css: "profile", js: "profile", activePage: "profile" } as unknown as Awaited<
    ReturnType<typeof authPageService.getProfilePageData>
>;
const changesData = { transactions: [] } as unknown as Awaited<
    ReturnType<typeof salaryPageService.getChangesList>
>;
const historyData = { payouts: [] } as unknown as Awaited<
    ReturnType<typeof salaryPageService.getHistory>
>;
const viewOptions = [
    { key: "changes", label: "Salary changes list" },
    { key: "history", label: "Salary history" },
    { key: "yearly", label: "Yearly table" },
];
const yearlyData = { year: 2025, rows: [] } as unknown as Awaited<
    ReturnType<typeof salaryPageService.getYearlyTable>
>;

const actor = { userId: "account", role: "WORKER", companyId: "company" };

const run = async (query: Record<string, unknown>, cookies: Record<string, unknown> = {}) => {
    vi.mocked(authPageService.getProfilePageData).mockResolvedValue(profileData);
    vi.mocked(salaryPageService.getChangesList).mockResolvedValue(changesData);
    vi.mocked(salaryPageService.getYearlyTable).mockResolvedValue(yearlyData);
    vi.mocked(salaryPageService.getHistory).mockResolvedValue(historyData);
    const req = { user: actor, query, cookies } as unknown as Request;
    const res = { setHeader: vi.fn(), render: vi.fn(), redirect: vi.fn(), cookie: vi.fn() };
    await salaryPageController.salary(req, res as unknown as Response);
    return res;
};

describe("salaryPageController", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders the changes list with a validated range and page by default", async () => {
        const res = await run({ from: "2026-01-01", to: "2026-03-31", page: "2" });

        expect(salaryPageService.getChangesList).toHaveBeenCalledExactlyOnceWith(actor, {
            from: "2026-01-01",
            to: "2026-03-31",
            page: 2,
            year: undefined,
            view: undefined,
        });
        expect(salaryPageService.getHistory).not.toHaveBeenCalled();
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.render).toHaveBeenCalledWith("pages/salary", {
            ...profileData,
            ...changesData,
            view: "changes",
            viewOptions,
            css: "salary",
            js: "salary",
            activePage: "salary",
            hideBrand: true,
        });
    });

    it("renders the history when the saved view cookie asks for it", async () => {
        const res = await run({ page: "2" }, { salary_view: "history" });

        expect(salaryPageService.getHistory).toHaveBeenCalledExactlyOnceWith(actor, 2);
        expect(salaryPageService.getChangesList).not.toHaveBeenCalled();
        expect(res.render).toHaveBeenCalledWith(
            "pages/salary",
            expect.objectContaining({ ...historyData, view: "history" }),
        );
    });

    it("renders the yearly table for the requested year", async () => {
        const res = await run({ year: "2025" }, { salary_view: "yearly" });

        expect(salaryPageService.getYearlyTable).toHaveBeenCalledExactlyOnceWith(actor, 2025);
        expect(res.render).toHaveBeenCalledWith(
            "pages/salary",
            expect.objectContaining({ ...yearlyData, view: "yearly" }),
        );
    });

    it("passes no year to the yearly table when the year is malformed", async () => {
        await run({ year: "twenty" }, { salary_view: "yearly" });

        expect(salaryPageService.getYearlyTable).toHaveBeenCalledExactlyOnceWith(actor, undefined);
    });

    it("ignores an unknown saved view", async () => {
        const res = await run({}, { salary_view: "chart" });

        expect(salaryPageService.getChangesList).toHaveBeenCalledOnce();
        expect(res.render).toHaveBeenCalledWith(
            "pages/salary",
            expect.objectContaining({ view: "changes" }),
        );
    });

    it("saves a chosen view in a cookie and redirects to the clean URL", async () => {
        const res = await run({ view: "history", page: "3" });

        expect(res.cookie).toHaveBeenCalledWith("salary_view", "history", {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/salary",
            maxAge: 365 * 24 * 60 * 60 * 1000,
        });
        expect(res.redirect).toHaveBeenCalledWith("/salary");
        expect(res.render).not.toHaveBeenCalled();
    });

    it("falls back to defaults for malformed query values", async () => {
        const res = await run({ from: "yesterday", to: "2026-02-30", page: "-3", view: "chart" });

        expect(res.cookie).not.toHaveBeenCalled();
        expect(salaryPageService.getChangesList).toHaveBeenCalledExactlyOnceWith(actor, {
            from: undefined,
            to: undefined,
            page: 1,
            year: undefined,
            view: undefined,
        });
    });

    it("redirects to login when the authenticated account is missing", async () => {
        const res = { redirect: vi.fn(), render: vi.fn(), setHeader: vi.fn() };

        await salaryPageController.salary({ query: {} } as Request, res as unknown as Response);

        expect(res.redirect).toHaveBeenCalledWith("/login");
        expect(res.render).not.toHaveBeenCalled();
    });
});
