import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { leaveBalanceListSchema, leaveTransactionListSchema } from "./leave-balance.schema.js";
import { leaveBalanceService } from "./leave-balance.service.js";

import type { Request, Response } from "express";
import type { LeaveBalanceService } from "./leave-balance.service.js";

export class LeaveBalanceController {
    constructor(private readonly service: LeaveBalanceService = leaveBalanceService) {
        this.list = this.list.bind(this);
        this.listTransactions = this.listTransactions.bind(this);
    }

    async list(req: Request, res: Response) {
        const { employeeId } = leaveBalanceListSchema.parse(req.query);
        const leaveBalances = await this.service.getBalances(getAuthUser(req), employeeId);

        res.status(HttpStatus.OK).json({ success: true, leaveBalances });
    }

    async listTransactions(req: Request, res: Response) {
        const result = await this.service.getTransactions(
            getAuthUser(req),
            leaveTransactionListSchema.parse(req.query),
        );

        res.status(HttpStatus.OK).json({ success: true, ...result });
    }
}

export const leaveBalanceController = new LeaveBalanceController();
