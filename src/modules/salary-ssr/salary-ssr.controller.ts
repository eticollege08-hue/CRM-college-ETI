import { z } from "zod";

import { getAuthCookieSecure } from "#config/auth.config.js";
import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";

import {
    PAGE_DATA,
    PAGE_PATH,
    SALARY_VIEW_COOKIE,
    SALARY_VIEW_OPTIONS,
    SALARY_VIEWS,
} from "./salary-ssr.constants.js";
import { salaryPageService } from "./salary-ssr.service.js";

import type { Request, Response } from "express";

const salaryViewSchema = z.enum([SALARY_VIEWS.CHANGES, SALARY_VIEWS.HISTORY, SALARY_VIEWS.YEARLY]);

// Hand-edited or stale links fall back to the current month / first page instead of an error page.
const salaryQuerySchema = z.object({
    from: z.iso.date().optional().catch(undefined),
    to: z.iso.date().optional().catch(undefined),
    page: z.coerce.number().int().positive().default(1).catch(1),
    year: z.coerce.number().int().min(1970).max(9999).optional().catch(undefined),
    view: salaryViewSchema.optional().catch(undefined),
});

type SalaryQuery = z.infer<typeof salaryQuerySchema>;
type SalaryView = z.infer<typeof salaryViewSchema>;

const getViewData = (view: SalaryView, accountId: string, query: SalaryQuery) => {
    if (view === SALARY_VIEWS.HISTORY) return salaryPageService.getHistory(accountId, query.page);
    if (view === SALARY_VIEWS.YEARLY)
        return salaryPageService.getYearlyTable(accountId, query.year);
    return salaryPageService.getChangesList(accountId, query);
};

export const salaryPageController = {
    async salary(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const query = salaryQuerySchema.parse(req.query);

        // The settings menu links to ?view=...: remember the choice and drop it from the URL.
        if (query.view) {
            res.cookie(SALARY_VIEW_COOKIE.NAME, query.view, {
                httpOnly: true,
                secure: getAuthCookieSecure(),
                sameSite: "lax",
                path: SALARY_VIEW_COOKIE.PATH,
                maxAge: SALARY_VIEW_COOKIE.MAX_AGE_MS,
            });
            return res.redirect("/salary");
        }

        const savedView = salaryViewSchema.safeParse(req.cookies?.[SALARY_VIEW_COOKIE.NAME]);
        const view = savedView.success ? savedView.data : SALARY_VIEWS.CHANGES;
        const profileData = await authPageService.getProfilePageData(accountId);
        const salaryData = getViewData(view, accountId, query);

        res.setHeader("Cache-Control", "no-store");
        res.render(PAGE_PATH.SALARY, {
            ...profileData,
            ...salaryData,
            view,
            viewOptions: SALARY_VIEW_OPTIONS,
            ...PAGE_DATA.SALARY,
        });
    },
};
