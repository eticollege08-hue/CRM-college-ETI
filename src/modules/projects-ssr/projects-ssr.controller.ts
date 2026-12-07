import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { estimateService } from "#modules/estimates/estimate.service.js";
import { getAuthUser } from "#utils/auth-user.util.js";
import { uuidSchema } from "#schemas/id.schema.js";
import {
    ESTIMATE_PAGE,
    PROJECTS_PAGE,
    PROJECT_CREATE_PAGE,
    PROJECT_DETAILS_PAGE,
} from "./projects-ssr.constants.js";
import { projectsPageService } from "./projects-ssr.service.js";

import type { Request, Response } from "express";

export const projectsPageController = {
    async estimates(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId } = getAuthUser(req);
        const [profileData, estimateData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            estimateService.getList(
                {
                    page: 1,
                    pageSize: 100,
                    sortBy: "createdAt",
                    sortOrder: "desc",
                },
                companyId,
            ),
        ]);
        res.setHeader("Cache-Control", "no-store");
        res.render(ESTIMATE_PAGE.path, {
            ...profileData,
            estimates: estimateData.estimates,
            hideBrand: true,
            ...ESTIMATE_PAGE.data,
        });
    },
    async index(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId } = getAuthUser(req);
        const [profileData, pageData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            projectsPageService.getPageData(companyId),
        ]);
        const payload = { ...profileData, ...pageData, hideBrand: true };
        res.render(PROJECTS_PAGE.path, { ...payload, ...PROJECTS_PAGE.data });
    },
    async details(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId } = getAuthUser(req);
        const { id } = uuidSchema.parse(req.params);
        const [profileData, pageData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            projectsPageService.getProject(id, companyId),
        ]);
        const payload = { ...profileData, ...pageData, hideBrand: true };
        res.setHeader("Cache-Control", "no-store");
        res.render(PROJECT_DETAILS_PAGE.path, { ...payload, ...PROJECT_DETAILS_PAGE.data });
    },
    async createPage(req: Request, res: Response) {
        const accountId = req.user?.userId;
        if (!accountId) return res.redirect("/login");
        const { companyId } = getAuthUser(req);
        const [profileData, pageData] = await Promise.all([
            authPageService.getProfilePageData(accountId),
            projectsPageService.getCreatePageData(companyId),
        ]);
        const currentEmployee = profileData.profile.employee;
        const employees = pageData.employees.some(({ id }) => id === currentEmployee.id)
            ? pageData.employees
            : [
                  {
                      id: currentEmployee.id,
                      fullName: currentEmployee.fullName,
                      position: currentEmployee.position,
                  },
                  ...pageData.employees,
              ];
        const payload = { ...profileData, ...pageData, employees, hideBrand: true };
        res.setHeader("Cache-Control", "no-store");
        res.render(PROJECT_CREATE_PAGE.path, { ...payload, ...PROJECT_CREATE_PAGE.data });
    },
};
