import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAYMENT_MESSAGES } from "./payment.constants.js";
import { paymentListSchema } from "./payment.schema.js";
import { paymentService } from "./payment.service.js";

import type { Request, Response } from "express";
import type { PaymentService } from "./payment.service.js";

export class PaymentController {
    constructor(private readonly service: PaymentService = paymentService) {
        this.list = this.list.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.update = this.update.bind(this);
        this.delete = this.delete.bind(this);
        this.submit = this.submit.bind(this);
        this.approve = this.approve.bind(this);
        this.reject = this.reject.bind(this);
        this.pay = this.pay.bind(this);
        this.cancel = this.cancel.bind(this);
    }

    async list(req: Request, res: Response) {
        const result = await this.service.list(
            getAuthUser(req),
            paymentListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, ...result });
    }

    async getById(req: Request, res: Response) {
        const payment = await this.service.getById(getAuthUser(req), String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, payment });
    }

    async create(req: Request, res: Response) {
        const payment = await this.service.create(getAuthUser(req).companyId, req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: PAYMENT_MESSAGES.CREATED,
            payment,
        });
    }

    async submit(req: Request, res: Response) {
        const payment = await this.service.submit(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYMENT_MESSAGES.SUBMITTED,
            payment,
        });
    }

    async approve(req: Request, res: Response) {
        const payment = await this.service.approve(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYMENT_MESSAGES.APPROVED,
            payment,
        });
    }

    async reject(req: Request, res: Response) {
        const payment = await this.service.reject(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYMENT_MESSAGES.REJECTED,
            payment,
        });
    }

    async update(req: Request, res: Response) {
        const payment = await this.service.updateDraft(
            getAuthUser(req).companyId,
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYMENT_MESSAGES.UPDATED,
            payment,
        });
    }

    async delete(req: Request, res: Response) {
        await this.service.deleteDraft(getAuthUser(req).companyId, String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, message: PAYMENT_MESSAGES.DELETED });
    }

    async pay(req: Request, res: Response) {
        const payment = await this.service.pay(getAuthUser(req).companyId, String(req.params.id));

        res.status(HttpStatus.OK).json({ success: true, message: PAYMENT_MESSAGES.PAID, payment });
    }

    async cancel(req: Request, res: Response) {
        const payment = await this.service.cancel(
            getAuthUser(req),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYMENT_MESSAGES.CANCELLED,
            payment,
        });
    }
}

export const paymentController = new PaymentController();
