import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAYROLL_SETTINGS_MESSAGES } from "./payroll-settings.constants.js";
import { payrollSettingsService } from "./payroll-settings.service.js";

import type { Request, Response } from "express";
import type { PayrollSettingsService } from "./payroll-settings.service.js";

export class PayrollSettingsController {
    constructor(private readonly service: PayrollSettingsService = payrollSettingsService) {
        this.get = this.get.bind(this);
        this.update = this.update.bind(this);
    }

    async get(req: Request, res: Response) {
        const payrollSettings = await this.service.get(getAuthUser(req).companyId);

        res.status(HttpStatus.OK).json({ success: true, payrollSettings });
    }

    async update(req: Request, res: Response) {
        const payrollSettings = await this.service.update(getAuthUser(req).companyId, req.body);

        res.status(HttpStatus.OK).json({
            success: true,
            message: PAYROLL_SETTINGS_MESSAGES.UPDATED,
            payrollSettings,
        });
    }
}

export const payrollSettingsController = new PayrollSettingsController();
