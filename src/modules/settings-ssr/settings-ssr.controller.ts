import { z } from "zod";

import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_DATA, PAGE_PATH, SETTINGS_TABS } from "./settings-ssr.constants.js";
import { settingsPageService } from "./settings-ssr.service.js";

import type { Request, Response } from "express";

// A stale or hand-edited tab falls back to the first tab instead of an error page.
const settingsQuerySchema = z.object({
    tab: z.enum(SETTINGS_TABS).default("work").catch("work"),
});

export const settingsPageController = {
    async settings(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { tab } = settingsQuerySchema.parse(req.query);
        const { companyId } = getAuthUser(req);
        const [profileData, pageData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            settingsPageService.getPageData(companyId),
        ]);
        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.SETTINGS, {
            ...profileData,
            ...pageData,
            ...PAGE_DATA.SETTINGS,
            activeTab: tab,
        });
    },
};
