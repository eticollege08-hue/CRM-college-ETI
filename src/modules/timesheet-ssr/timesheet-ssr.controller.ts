import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_DATA, PAGE_PATH } from "./timesheet-ssr.constants.js";
import { timesheetPageService } from "./timesheet-ssr.service.js";

import type { Request, Response } from "express";

export const timesheetPageController = {
    async timesheet(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId } = getAuthUser(req);
        const [profileData, timesheetData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            timesheetPageService.getPageData(companyId),
        ]);
        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.TIMESHEET, {
            ...profileData,
            ...timesheetData,
            ...PAGE_DATA.TIMESHEET,
        });
    },
};
