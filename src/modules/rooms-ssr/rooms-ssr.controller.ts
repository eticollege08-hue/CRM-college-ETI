import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { ROOMS_PAGE } from "./rooms-ssr.constants.js";
import { roomsPageService } from "./rooms-ssr.service.js";

import type { Request, Response } from "express";

export const roomsPageController = {
    async index(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId, role } = getAuthUser(req);
        const [profileData, pageData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            roomsPageService.getPageData(companyId),
        ]);
        const canManage = role === "OWNER" || role === "MANAGER";
        const payload = {
            ...profileData,
            ...pageData,
            ...ROOMS_PAGE.data,
            canManage,
            hideBrand: true,
        };
        res.setHeader("Cache-Control", "no-store");
        res.render(ROOMS_PAGE.path, payload);
    },
};
