import { afterEach, describe, expect, it, vi } from "vitest";

import { authPageService } from "../../src/modules/auth-ssr/auth-ssr.service.js";
import { settingsPageController } from "../../src/modules/settings-ssr/settings-ssr.controller.js";
import { settingsPageService } from "../../src/modules/settings-ssr/settings-ssr.service.js";

import type { Request, Response } from "express";

vi.mock("../../src/modules/auth-ssr/auth-ssr.service.js", () => ({
    authPageService: { getProfilePageData: vi.fn() },
}));
vi.mock("../../src/modules/settings-ssr/settings-ssr.service.js", () => ({
    settingsPageService: { getPageData: vi.fn() },
}));

const profileData = { css: "profile", js: "profile", activePage: "profile" } as unknown as Awaited<
    ReturnType<typeof authPageService.getProfilePageData>
>;
const pageData = { workTypes: [], leaveTypes: [] } as unknown as Awaited<
    ReturnType<typeof settingsPageService.getPageData>
>;

const run = async (query: Record<string, unknown>) => {
    vi.mocked(authPageService.getProfilePageData).mockResolvedValue(profileData);
    vi.mocked(settingsPageService.getPageData).mockResolvedValue(pageData);
    const req = {
        user: { userId: "account", companyId: "company", role: "OWNER" },
        query,
    } as unknown as Request;
    const res = { setHeader: vi.fn(), render: vi.fn(), redirect: vi.fn() };
    await settingsPageController.settings(req, res as unknown as Response);
    return res;
};

describe("settingsPageController", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders the settings page for the company from the JWT", async () => {
        const res = await run({ tab: "leave" });

        expect(authPageService.getProfilePageData).toHaveBeenCalledExactlyOnceWith("account");
        expect(settingsPageService.getPageData).toHaveBeenCalledExactlyOnceWith("company");
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
        expect(res.render).toHaveBeenCalledWith("pages/settings", {
            ...profileData,
            ...pageData,
            css: "settings",
            js: "settings",
            activePage: "settings",
            hideBrand: true,
            activeTab: "leave",
        });
    });

    it("falls back to the work tab for a missing or unknown tab", async () => {
        for (const query of [
            {},
            { tab: "general" },
            { tab: "billing" },
            { tab: ["leave", "work"] },
        ]) {
            const res = await run(query);

            expect(res.render).toHaveBeenCalledWith(
                "pages/settings",
                expect.objectContaining({ activeTab: "work" }),
            );
        }
    });

    it("redirects to login when the authenticated account is missing", async () => {
        const res = { redirect: vi.fn(), render: vi.fn(), setHeader: vi.fn() };

        await settingsPageController.settings({ query: {} } as Request, res as unknown as Response);

        expect(res.redirect).toHaveBeenCalledWith("/login");
        expect(res.render).not.toHaveBeenCalled();
        expect(settingsPageService.getPageData).not.toHaveBeenCalled();
    });
});
