import { z } from "zod";

import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";

import { PAGE_DATA, PAGE_PATH } from "./salary-ssr.constants.js";
import { salaryPageService } from "./salary-ssr.service.js";

import type { Request, Response } from "express";

// Hand-edited or stale links fall back to the current month / first page instead of an error page.
const salaryQuerySchema = z.object({
    from: z.iso.date().optional().catch(undefined),
    to: z.iso.date().optional().catch(undefined),
    page: z.coerce.number().int().positive().default(1).catch(1),
});

export const salaryPageController = {
    async salary(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const query = salaryQuerySchema.parse(req.query);
        const profileData = await authPageService.getProfilePageData(accountId);
        const salaryData = salaryPageService.getPageData(accountId, query);
        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.SALARY, {
            ...profileData,
            ...salaryData,
            ...PAGE_DATA.SALARY,
        });
    },
};
