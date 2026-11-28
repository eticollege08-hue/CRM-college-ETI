import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { payrollEntryListSchema } from "./payroll-entry.schema.js";
import { payrollEntryService } from "./payroll-entry.service.js";

import type { Request, Response } from "express";
import type { PayrollEntryService } from "./payroll-entry.service.js";

export class PayrollEntryController {
    constructor(private readonly service: PayrollEntryService = payrollEntryService) {
        this.list = this.list.bind(this);
        this.getById = this.getById.bind(this);
    }

    async list(req: Request, res: Response) {
        const { payrollId } = payrollEntryListSchema.parse(req.query);
        const payrollEntries = await this.service.listByPayroll(
            getAuthUser(req).companyId,
            payrollId,
        );

        res.status(HttpStatus.OK).json({ success: true, payrollEntries });
    }

    async getById(req: Request, res: Response) {
        const payrollEntry = await this.service.getById(
            getAuthUser(req).companyId,
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, payrollEntry });
    }
}

export const payrollEntryController = new PayrollEntryController();
