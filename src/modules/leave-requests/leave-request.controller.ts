import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { LEAVE_REQUEST_MESSAGES } from "./leave-request.constants.js";
import { leaveRequestListSchema } from "./leave-request.schema.js";
import { leaveRequestService } from "./leave-request.service.js";

import type { Request, Response } from "express";
import type { LeaveRequestService } from "./leave-request.service.js";

export class LeaveRequestController {
    constructor(private readonly service: LeaveRequestService = leaveRequestService) {
        this.list = this.list.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.approve = this.approve.bind(this);
        this.reject = this.reject.bind(this);
        this.cancel = this.cancel.bind(this);
    }

    async list(req: Request, res: Response) {
        const result = await this.service.list(
            getAuthUser(req),
            leaveRequestListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, ...result });
    }

    async getById(req: Request, res: Response) {
        const leaveRequest = await this.service.getById(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, leaveRequest });
    }

    async create(req: Request, res: Response) {
        const leaveRequest = await this.service.create(getAuthUser(req), req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: LEAVE_REQUEST_MESSAGES.CREATED,
            leaveRequest,
        });
    }

    async approve(req: Request, res: Response) {
        const leaveRequest = await this.service.approve(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: LEAVE_REQUEST_MESSAGES.APPROVED,
            leaveRequest,
        });
    }

    async reject(req: Request, res: Response) {
        const leaveRequest = await this.service.reject(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: LEAVE_REQUEST_MESSAGES.REJECTED,
            leaveRequest,
        });
    }

    async cancel(req: Request, res: Response) {
        const leaveRequest = await this.service.cancel(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: LEAVE_REQUEST_MESSAGES.CANCELLED,
            leaveRequest,
        });
    }
}

export const leaveRequestController = new LeaveRequestController();
