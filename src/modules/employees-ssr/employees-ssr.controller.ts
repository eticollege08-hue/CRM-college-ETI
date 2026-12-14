import { employeeService } from "#modules/employees/employee.service.js";
import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { ADD_EMPLOYEE_PAGE, EMPLOYEE_DETAILS_PAGE } from "./employees-ssr.constants.js";
import { employeesPageService } from "./employees-ssr.service.js";

import type { Request, Response } from "express";

export const employeesPageController = {
    async profile(req: Request, res: Response) {
        const actor = getAuthUser(req);
        const { id } = uuidSchema.parse(req.params);
        const payload = await employeesPageService.getProfilePageData(id, actor);
        res.render(EMPLOYEE_DETAILS_PAGE.path, {
            profile: (await authPageService.getProfilePageData(actor.userId)).profile,
            ...EMPLOYEE_DETAILS_PAGE.data,
            ...payload,
            candidates: ["OWNER", "HR"].includes(actor.role)
                ? await employeeService.getAll(actor.companyId)
                : [],
        });
    },

    async add(_req: Request, res: Response) {
        res.render(ADD_EMPLOYEE_PAGE.path, ADD_EMPLOYEE_PAGE.data);
    },
};
