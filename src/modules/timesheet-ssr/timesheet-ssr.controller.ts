import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_DATA, PAGE_PATH } from "./timesheet-ssr.constants.js";
import { timesheetQuerySchema } from "./timesheet-ssr.schema.js";
import { timesheetPageService } from "./timesheet-ssr.service.js";

import type { Request, Response } from "express";

export const timesheetPageController = {
    async timesheet(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const actor = getAuthUser(req);
        const query = timesheetQuerySchema.parse(req.query);
        const [profileData, { details, projectTypes, ...timesheetData }] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            timesheetPageService.getPageData(actor, query),
        ]);
        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.TIMESHEET, {
            ...profileData,
            ...timesheetData,
            ...PAGE_DATA.TIMESHEET,
            // "<" is escaped so that a comment cannot close the JSON script tag.
            bootstrap: JSON.stringify({ details, projectTypes }).replaceAll("<", "\\u003c"),
        });
    },
};
