import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { TIME_ENTRY_MESSAGES } from "./time-entry.constants.js";
import { timeEntryListSchema } from "./time-entry.schema.js";
import { timeEntryService } from "./time-entry.service.js";

import type { Request, Response } from "express";
import type { TimeEntryService } from "./time-entry.service.js";

export class TimeEntryController {
    constructor(private readonly service: TimeEntryService = timeEntryService) {
        this.list = this.list.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.update = this.update.bind(this);
        this.delete = this.delete.bind(this);
        this.submit = this.submit.bind(this);
        this.approve = this.approve.bind(this);
        this.reject = this.reject.bind(this);
    }

    async list(req: Request, res: Response) {
        const result = await this.service.list(
            getAuthUser(req),
            timeEntryListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, ...result });
    }

    async getById(req: Request, res: Response) {
        const timeEntry = await this.service.getById(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, timeEntry });
    }

    async create(req: Request, res: Response) {
        const timeEntry = await this.service.create(getAuthUser(req), req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: TIME_ENTRY_MESSAGES.CREATED,
            timeEntry,
        });
    }

    async update(req: Request, res: Response) {
        const timeEntry = await this.service.update(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_ENTRY_MESSAGES.UPDATED,
            timeEntry,
        });
    }

    async delete(req: Request, res: Response) {
        await this.service.delete(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, message: TIME_ENTRY_MESSAGES.DELETED });
    }

    async submit(req: Request, res: Response) {
        const timeEntry = await this.service.submit(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_ENTRY_MESSAGES.SUBMITTED,
            timeEntry,
        });
    }

    async approve(req: Request, res: Response) {
        const timeEntry = await this.service.approve(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_ENTRY_MESSAGES.APPROVED,
            timeEntry,
        });
    }

    async reject(req: Request, res: Response) {
        const timeEntry = await this.service.reject(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: TIME_ENTRY_MESSAGES.REJECTED,
            timeEntry,
        });
    }
}

export const timeEntryController = new TimeEntryController();
