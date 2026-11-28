import { HttpStatus } from "#constants/http-status.constants.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { ApiError } from "#utils/error.util.js";
import { countWorkingHours } from "#utils/working-hours.util.js";

import { PAYROLL_MESSAGES } from "./payroll.constants.js";
import { payrollRepository } from "./payroll.repository.js";

import type { Prisma } from "@prisma/client";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollRepository } from "./payroll.repository.js";
import type { PayrollCreateInput, PayrollUpdateInput } from "./payroll.types.js";

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_MESSAGES.NOT_FOUND);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

export function validatePeriod({ periodStart, periodEnd }: PayrollCreateInput) {
    if (periodStart >= periodEnd) {
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, PAYROLL_MESSAGES.INVALID_PERIOD, [
            { field: "periodEnd", message: PAYROLL_MESSAGES.INVALID_PERIOD },
        ]);
    }
}

function withWorkingHours(period: PayrollCreateInput) {
    return { ...period, workingHours: countWorkingHours(period.periodStart, period.periodEnd) };
}

export class PayrollService {
    constructor(
        private readonly repository: PayrollRepository = payrollRepository,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
    ) {}

    async getAll(companyId: string) {
        return await this.repository.getActiveList(companyId);
    }

    async getById(companyId: string, id: string) {
        const payroll = await this.repository.getActiveById(companyId, id);
        if (!payroll) notFound();

        return payroll;
    }

    // A transaction because the payroll and its employees' entries are created together.
    async create(companyId: string, data: PayrollCreateInput) {
        validatePeriod(data);

        return await this.repository.transaction(async (tx) => {
            await this.assertNoOverlap(companyId, data, null, tx);

            const payroll = await this.repository.create(companyId, withWorkingHours(data), tx);
            await this.payrollEntries.createForPayroll(companyId, payroll, tx);

            return payroll;
        });
    }

    // Like time types: the old row is deactivated and a new one takes over its entries,
    // so the previous period stays in history.
    async update(companyId: string, id: string, data: PayrollUpdateInput) {
        return await this.repository.transaction(async (tx) => {
            const current = await this.repository.getActiveById(companyId, id, tx);
            if (!current) notFound();

            const period = {
                periodStart: data.periodStart ?? current.periodStart,
                periodEnd: data.periodEnd ?? current.periodEnd,
            };
            validatePeriod(period);
            await this.assertNoOverlap(companyId, period, id, tx);

            if (!(await this.repository.deactivate(companyId, id, tx))) notFound();
            const created = await this.repository.create(companyId, withWorkingHours(period), tx);
            await this.repository.moveEntries(companyId, id, created.id, tx);
            await this.payrollEntries.recalculateForPeriod(companyId, created, tx);

            return created;
        });
    }

    // Entries are created with the payroll, so only empty ones (no lines, adjustments or
    // payments) may go; they are removed together with the payroll.
    async delete(companyId: string, id: string) {
        await this.repository.transaction(async (tx) => {
            if (!(await this.repository.getActiveById(companyId, id, tx))) notFound();
            if (await this.payrollEntries.hasLinkedData(companyId, id, tx)) {
                conflict(PAYROLL_MESSAGES.HAS_ENTRIES);
            }

            if (!(await this.repository.deactivate(companyId, id, tx))) notFound();
            await this.payrollEntries.deleteForPayroll(companyId, id, tx);
        });
    }

    private async assertNoOverlap(
        companyId: string,
        period: PayrollCreateInput,
        excludeId: string | null,
        tx?: Prisma.TransactionClient,
    ) {
        if (await this.repository.findActiveOverlap(companyId, period, excludeId, tx)) {
            conflict(PAYROLL_MESSAGES.OVERLAP);
        }
    }
}

export const payrollService = new PayrollService();
