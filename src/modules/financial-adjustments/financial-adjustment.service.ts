import { HttpStatus } from "#constants/http-status.constants.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { ApiError } from "#utils/error.util.js";

import { FINANCIAL_ADJUSTMENT_MESSAGES } from "./financial-adjustment.constants.js";
import { financialAdjustmentRepository } from "./financial-adjustment.repository.js";

import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "#modules/payrolls/payroll.service.js";
import type { FinancialAdjustmentRepository } from "./financial-adjustment.repository.js";
import type {
    FinancialAdjustmentCreateInput,
    FinancialAdjustmentListQuery,
} from "./financial-adjustment.types.js";

type FinancialAdjustmentRow = {
    amount: { toString(): string };
    payrollEntryAdjustments: { payrollEntry: { payrollId: string } }[];
};

function serialize<T extends FinancialAdjustmentRow>({ payrollEntryAdjustments, ...row }: T) {
    return {
        ...row,
        amount: Number(row.amount.toString()),
        payrollId: payrollEntryAdjustments[0]?.payrollEntry.payrollId ?? null,
    };
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, FINANCIAL_ADJUSTMENT_MESSAGES.NOT_FOUND);
}

export class FinancialAdjustmentService {
    constructor(
        private readonly repository: FinancialAdjustmentRepository = financialAdjustmentRepository,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
        private readonly payrolls: PayrollService = payrollService,
    ) {}

    async getAll(companyId: string, query: FinancialAdjustmentListQuery) {
        return (await this.repository.getActiveList(companyId, query)).map(serialize);
    }

    async getById(companyId: string, id: string) {
        const row = await this.repository.getActiveById(companyId, id);
        if (!row) notFound();

        return serialize(row);
    }

    // The adjustment joins the company payroll whose period contains its creation time;
    // without such a payroll it stays unlinked.
    async create(companyId: string, data: FinancialAdjustmentCreateInput) {
        return await this.repository.transaction(async (tx) => {
            const employee = await this.repository.getEmployee(companyId, data.employeeId, tx);
            if (!employee) {
                throw new ApiError(
                    HttpStatus.NOT_FOUND,
                    FINANCIAL_ADJUSTMENT_MESSAGES.EMPLOYEE_NOT_FOUND,
                );
            }

            const effectiveAt = data.effectiveAt ?? new Date();
            if (employee.deletedAt && effectiveAt >= employee.deletedAt) {
                throw new ApiError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    FINANCIAL_ADJUSTMENT_MESSAGES.AFTER_DISMISSAL,
                    [
                        {
                            field: "effectiveAt",
                            message: FINANCIAL_ADJUSTMENT_MESSAGES.AFTER_DISMISSAL,
                        },
                    ],
                );
            }

            const created = await this.repository.create(companyId, { ...data, effectiveAt }, tx);
            // The payroll of effectiveAt opens itself if it does not exist yet.
            await this.payrolls.ensurePayrollAt(companyId, created.effectiveAt, tx);
            await this.payrollEntries.linkAdjustment(companyId, created, tx);

            const row = await this.repository.getActiveById(companyId, created.id, tx);
            if (!row) notFound();

            return serialize(row);
        });
    }

    async delete(companyId: string, id: string) {
        await this.repository.transaction(async (tx) => {
            if (!(await this.repository.deactivate(companyId, id, tx))) notFound();
            // A deleted adjustment must no longer count towards the payroll total.
            await this.payrollEntries.unlinkAdjustment(companyId, id, tx);
        });
    }
}

export const financialAdjustmentService = new FinancialAdjustmentService();
