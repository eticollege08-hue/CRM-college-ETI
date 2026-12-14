import { leaveFormSummary } from "#modules/auth-ssr/auth-ssr.leave-bank.js";
import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { calendarQuerySchema } from "#modules/events/event.schema.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_PATH } from "./calendar-ssr.constants.js";
import { calendarPageService } from "./calendar-ssr.service.js";

import type { Request, Response } from "express";

export const calendarPageController = {
    async calendar(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const actor = getAuthUser(req);
        const query = calendarQuerySchema.parse(req.query);
        const [profileData, calendarData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            calendarPageService.getPageData(
                {
                    ...query,
                    timeZone: req.query.timeZone === undefined ? "Europe/Kiev" : query.timeZone,
                },
                actor,
            ),
        ]);
        // The leave request form shows what is free for each type before the request is sent.
        const employeeId = profileData.profile.employee?.id;
        const leaveSummary = employeeId
            ? leaveFormSummary(await authPageService.getLeaveBankData(actor, employeeId))
            : null;
        const payload = {
            ...profileData,
            ...calendarData,
            leaveBootstrap: JSON.stringify(leaveSummary).replaceAll("<", "\\u003c"),
            // The page compares it with event.ownerAccountId to offer edit/delete to the author.
            accountId,
            css: "calendar",
            js: "calendar",
            activePage: "calendar",
            hideBrand: true,
        };
        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.CALENDAR, payload);
    },
};
