import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { SALARY_MESSAGES } from "./salary.constants.js";
import { salaryService } from "./salary.service.js";

import type { Request, Response } from "express";
import type { SalaryService } from "./salary.service.js";

export class SalaryController {
    constructor(private readonly service: SalaryService = salaryService) {
        this.getAll = this.getAll.bind(this);
        this.create = this.create.bind(this);
        this.replace = this.replace.bind(this);
    }

    async getAll(req: Request, res: Response) {
        const salaries = await this.service.list(getAuthUser(req), String(req.params.employeeId));

        res.status(HttpStatus.OK).json({ success: true, salaries });
    }

    async create(req: Request, res: Response) {
        const salary = await this.service.create(
            getAuthUser(req),
            String(req.params.employeeId),
            req.body,
        );

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: SALARY_MESSAGES.CREATED,
            salary,
        });
    }

    async replace(req: Request, res: Response) {
        const salary = await this.service.replace(
            getAuthUser(req),
            String(req.params.employeeId),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: SALARY_MESSAGES.REPLACED,
            salary,
        });
    }
}

export const salaryController = new SalaryController();
