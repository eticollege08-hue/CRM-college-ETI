import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAYROLL_MESSAGES } from "./payroll.constants.js";
import { payrollService } from "./payroll.service.js";

import type { Request, Response } from "express";
import type { PayrollService } from "./payroll.service.js";

export class PayrollController {
    constructor(private readonly service: PayrollService = payrollService) {
        this.getAll = this.getAll.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.update = this.update.bind(this);
        this.delete = this.delete.bind(this);
        this.close = this.close.bind(this);
        this.reopen = this.reopen.bind(this);
        this.markPaid = this.markPaid.bind(this);
    }

    async close(req: Request, res: Response) {
        const payroll = await this.service.close(getAuthUser(req).companyId, String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYROLL_MESSAGES.CLOSED,
            payroll,
        });
    }

    async reopen(req: Request, res: Response) {
        const payroll = await this.service.reopen(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYROLL_MESSAGES.REOPENED,
            payroll,
        });
    }

    async markPaid(req: Request, res: Response) {
        const payroll = await this.service.markPaid(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, message: PAYROLL_MESSAGES.PAID, payroll });
    }

    async getAll(req: Request, res: Response) {
        const payrolls = await this.service.getAll(getAuthUser(req).companyId);

        res.status(HttpStatus.OK).json({ success: true, payrolls });
    }

    async getById(req: Request, res: Response) {
        const payroll = await this.service.getById(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, payroll });
    }

    async create(req: Request, res: Response) {
        const payroll = await this.service.create(getAuthUser(req).companyId, req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: PAYROLL_MESSAGES.CREATED,
            payroll,
        });
    }

    async update(req: Request, res: Response) {
        const payroll = await this.service.update(
            getAuthUser(req).companyId,
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYROLL_MESSAGES.UPDATED,
            payroll,
        });
    }

    async delete(req: Request, res: Response) {
        await this.service.delete(getAuthUser(req).companyId, String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, message: PAYROLL_MESSAGES.DELETED });
    }
}

export const payrollController = new PayrollController();
