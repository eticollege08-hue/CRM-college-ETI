import { z } from "zod";

import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_PATH } from "./auth-ssr.constants.js";
import { authPageService } from "./auth-ssr.service.js";

import type { Request, Response } from "express";

// Only same-site page paths are accepted, so a crafted link cannot send users to another site.
const returnPathSchema = z
    .string()
    .max(2000)
    .refine(
        (value) =>
            value.startsWith("/") &&
            !value.startsWith("//") &&
            !value.includes("\\") &&
            !value.startsWith("/api/") &&
            !value.startsWith("/login"),
    );
// Bad values are ignored rather than rejected: the sign-in page must always render.
const loginQuerySchema = z.object({
    next: returnPathSchema.optional().catch(undefined),
    reason: z.enum(["expired"]).optional().catch(undefined),
});

export const authPageController = {
    async login(req: Request, res: Response) {
        const { next, reason } = loginQuerySchema.parse(req.query);
        const data = await authPageService.getLoginPageData({ next, reason });
        res.render(PAGE_PATH.LOGIN, data);
    },
    async home(req: Request, res: Response) {
        const { userId, companyId } = getAuthUser(req);
        const data = await authPageService.getHomePageData({ userId, companyId });
        res.render(PAGE_PATH.HOME, data);
    },
    async profile(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const data = await authPageService.getProfilePageData(accountId);
        const leaveBank = await authPageService.getLeaveBankData(
            getAuthUser(req),
            data.profile.employee.id,
        );
        res.render(PAGE_PATH.PROFILE, { ...data, leaveBank });
    },
    async comingSoon(req: Request, res: Response, pageTitle: string, activePage: string) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const data = await authPageService.getComingSoonPageData(accountId, pageTitle, activePage);
        res.render(PAGE_PATH.COMING_SOON, data);
    },
};
