import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";
import { timeTypeService } from "./time-type.service.js";

import type { Request, Response } from "express";
import type { TimeTypeService } from "./time-type.service.js";

export class TimeTypeController {
    constructor(private readonly service: TimeTypeService = timeTypeService) {
        this.getAll = this.getAll.bind(this);
        this.getById = this.getById.bind(this);
        this.update = this.update.bind(this);
        this.updateLeavePolicy = this.updateLeavePolicy.bind(this);
    }

    async getAll(req: Request, res: Response) {
        const timeTypes = await this.service.getAll(getAuthUser(req).companyId);

        res.status(HttpStatus.OK).json({ success: true, timeTypes });
    }

    async getById(req: Request, res: Response) {
        const timeType = await this.service.getById(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, timeType });
    }

    async update(req: Request, res: Response) {
        const timeType = await this.service.update(
            getAuthUser(req).companyId,
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_TYPE_MESSAGES.UPDATED,
            timeType,
        });
    }

    async updateLeavePolicy(req: Request, res: Response) {
        const timeType = await this.service.updateLeavePolicy(
            getAuthUser(req).companyId,
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_TYPE_MESSAGES.LEAVE_POLICY_UPDATED,
            timeType,
        });
    }
}

export const timeTypeController = new TimeTypeController();
