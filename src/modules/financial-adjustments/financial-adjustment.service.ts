import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { FINANCIAL_ADJUSTMENT_MESSAGES } from "./financial-adjustment.constants.js";
import { financialAdjustmentRepository } from "./financial-adjustment.repository.js";

import type { FinancialAdjustmentRepository } from "./financial-adjustment.repository.js";
import type {
    FinancialAdjustmentCreateInput,
    FinancialAdjustmentListQuery,
} from "./financial-adjustment.types.js";

function serialize<T extends { amount: { toString(): string } }>(row: T) {
    return { ...row, amount: Number(row.amount.toString()) };
}

export class FinancialAdjustmentService {
    constructor(
        private readonly repository: FinancialAdjustmentRepository = financialAdjustmentRepository,
    ) {}

    async getAll(companyId: string, query: FinancialAdjustmentListQuery) {
        return (await this.repository.getActiveList(companyId, query)).map(serialize);
    }

    async getById(companyId: string, id: string) {
        const row = await this.repository.getActiveById(companyId, id);
        if (!row) {
            throw new ApiError(HttpStatus.NOT_FOUND, FINANCIAL_ADJUSTMENT_MESSAGES.NOT_FOUND);
        }

        return serialize(row);
    }

    async create(companyId: string, data: FinancialAdjustmentCreateInput) {
        if (!(await this.repository.employeeExists(companyId, data.employeeId))) {
            throw new ApiError(
                HttpStatus.NOT_FOUND,
                FINANCIAL_ADJUSTMENT_MESSAGES.EMPLOYEE_NOT_FOUND,
            );
        }

        return serialize(await this.repository.create(companyId, data));
    }

    async delete(companyId: string, id: string) {
        if (!(await this.repository.deactivate(companyId, id))) {
            throw new ApiError(HttpStatus.NOT_FOUND, FINANCIAL_ADJUSTMENT_MESSAGES.NOT_FOUND);
        }
    }
}

export const financialAdjustmentService = new FinancialAdjustmentService();
