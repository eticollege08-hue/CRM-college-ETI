import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { FINANCIAL_ADJUSTMENT_MESSAGES } from "./financial-adjustment.constants.js";
import { financialAdjustmentListSchema } from "./financial-adjustment.schema.js";
import { financialAdjustmentService } from "./financial-adjustment.service.js";

import type { Request, Response } from "express";
import type { FinancialAdjustmentService } from "./financial-adjustment.service.js";

export class FinancialAdjustmentController {
    constructor(private readonly service: FinancialAdjustmentService = financialAdjustmentService) {
        this.getAll = this.getAll.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.delete = this.delete.bind(this);
    }

    async getAll(req: Request, res: Response) {
        const financialAdjustments = await this.service.getAll(
            getAuthUser(req).companyId,
            financialAdjustmentListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, financialAdjustments });
    }

    async getById(req: Request, res: Response) {
        const financialAdjustment = await this.service.getById(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, financialAdjustment });
    }

    async create(req: Request, res: Response) {
        const financialAdjustment = await this.service.create(getAuthUser(req).companyId, req.body);

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: FINANCIAL_ADJUSTMENT_MESSAGES.CREATED,
            financialAdjustment,
        });
    }

    async delete(req: Request, res: Response) {
        await this.service.delete(getAuthUser(req).companyId, String(req.params.id));

        res.status(HttpStatus.OK).json({
            success: true,
            message: FINANCIAL_ADJUSTMENT_MESSAGES.DELETED,
        });
    }
}

export const financialAdjustmentController = new FinancialAdjustmentController();
