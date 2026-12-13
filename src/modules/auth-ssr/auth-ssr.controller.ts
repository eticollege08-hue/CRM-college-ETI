import { z } from "zod";

import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_PATH } from "./auth-ssr.constants.js";
import { authPageService } from "./auth-ssr.service.js";

import { HOME_PREVIEW, HR_HOME_PREVIEW, MANAGER_HOME_PREVIEW } from "./home-preview.constants.js";

import { EMPLOYEE_HOME_PREVIEW } from "./employee-preview.constants.js";
import { RECRUITER_HOME_PREVIEW } from "./recruiter-preview.constants.js";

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
        if (
            process.env.NODE_ENV === "development" &&
            "profile" in data &&
            ["OWNER", "HR", "MANAGER", "RECRUITER", "WORKER"].includes(data.profile.roleKey)
        ) {
            const role = data.profile.roleKey;
            const view = role === "OWNER" ? req.query.view : role.toLowerCase();
            const previews = new Map<string, object>([
                ["employee", EMPLOYEE_HOME_PREVIEW],
                ["worker", EMPLOYEE_HOME_PREVIEW],
                ["recruiter", RECRUITER_HOME_PREVIEW],
                ["manager", MANAGER_HOME_PREVIEW],
                ["hr", HR_HOME_PREVIEW],
            ]);
            const dashboardPreview =
                typeof view === "string" ? (previews.get(view) ?? HOME_PREVIEW) : HOME_PREVIEW;
            const widgets = ["profile", "metrics", "tasks", "actions", "activity"];
            const restored =
                typeof req.query.restored === "string" ? req.query.restored.split(",") : [];
            const failed =
                req.query.view === "error" ? widgets.filter((key) => !restored.includes(key)) : [];
            const retry = Object.fromEntries(
                failed.map((key) => {
                    const next = widgets.filter((item) => item === key || !failed.includes(item));
                    return [
                        key,
                        next.length === widgets.length
                            ? "/home"
                            : `/home?view=error&restored=${next.join(",")}`,
                    ];
                }),
            );
            const preview = req.query.view !== "live";
            return res.render(PAGE_PATH.HOME, {
                ...data,
                ...(preview ? dashboardPreview : {}),
                ...(req.query.view === "empty"
                    ? {
                          emptyOverview: true,
                          tasks: [],
                          counts: { All: 0 },
                          activity: [],
                          taskCaption: "Tasks and approvals",
                      }
                    : {}),
                retry,
                hasErrors: failed.length > 0,
                canPreview: true,
            });
        }
        res.render(PAGE_PATH.HOME, data);
    },
    async profile(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const data = await authPageService.getProfilePageData(accountId);
        res.render(PAGE_PATH.PROFILE, data);
    },
    async comingSoon(req: Request, res: Response, pageTitle: string, activePage: string) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const data = await authPageService.getComingSoonPageData(accountId, pageTitle, activePage);
        res.render(PAGE_PATH.COMING_SOON, data);
    },
};
