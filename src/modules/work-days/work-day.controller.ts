import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { WORK_DAY_MESSAGES } from "./work-day.constants.js";
import { workDayListSchema } from "./work-day.schema.js";
import { workDayService } from "./work-day.service.js";

import type { Request, Response } from "express";
import type { WorkDayService } from "./work-day.service.js";

export class WorkDayController {
    constructor(private readonly service: WorkDayService = workDayService) {
        this.list = this.list.bind(this);
        this.getById = this.getById.bind(this);
        this.logTime = this.logTime.bind(this);
        this.updateEntry = this.updateEntry.bind(this);
        this.deleteEntry = this.deleteEntry.bind(this);
        this.deleteDay = this.deleteDay.bind(this);
        this.submit = this.submit.bind(this);
        this.approve = this.approve.bind(this);
        this.reject = this.reject.bind(this);
    }

    async list(req: Request, res: Response) {
        const result = await this.service.list(
            getAuthUser(req),
            workDayListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, ...result });
    }

    async getById(req: Request, res: Response) {
        const workDay = await this.service.getById(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, workDay });
    }

    async logTime(req: Request, res: Response) {
        const workDay = await this.service.logTime(getAuthUser(req), req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: WORK_DAY_MESSAGES.LOGGED,
            workDay,
        });
    }

    async updateEntry(req: Request, res: Response) {
        const workDay = await this.service.updateEntry(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: WORK_DAY_MESSAGES.UPDATED,
            workDay,
        });
    }

    async deleteEntry(req: Request, res: Response) {
        const workDay = await this.service.deleteEntry(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: WORK_DAY_MESSAGES.ENTRY_DELETED,
            workDay,
        });
    }

    async deleteDay(req: Request, res: Response) {
        await this.service.deleteDay(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, message: WORK_DAY_MESSAGES.DELETED });
    }

    async submit(req: Request, res: Response) {
        const workDay = await this.service.submit(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: WORK_DAY_MESSAGES.SUBMITTED,
            workDay,
        });
    }

    async approve(req: Request, res: Response) {
        const workDay = await this.service.approve(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: WORK_DAY_MESSAGES.APPROVED,
            workDay,
        });
    }

    async reject(req: Request, res: Response) {
        const workDay = await this.service.reject(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: WORK_DAY_MESSAGES.REJECTED,
            workDay,
        });
    }
}

export const workDayController = new WorkDayController();
