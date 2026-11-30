import { HttpStatus } from "#constants/http-status.constants.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollSettingsService } from "#modules/payroll-settings/payroll-settings.service.js";
import { ApiError } from "#utils/error.util.js";
import { payrollPeriodAt } from "#utils/payroll-period.util.js";
import { countWorkingHours } from "#utils/working-hours.util.js";

import { PAYROLL_MESSAGES } from "./payroll.constants.js";
import { payrollRepository } from "./payroll.repository.js";

import type { PayrollStatus, Prisma } from "@prisma/client";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollSettingsService } from "#modules/payroll-settings/payroll-settings.service.js";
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

type PayrollRow = NonNullable<Awaited<ReturnType<PayrollRepository["getActiveById"]>>>;

function withWorkingHours(period: PayrollCreateInput) {
    return { ...period, workingHours: countWorkingHours(period.periodStart, period.periodEnd) };
}

export class PayrollService {
    constructor(
        private readonly repository: PayrollRepository = payrollRepository,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
        private readonly settings: PayrollSettingsService = payrollSettingsService,
    ) {}

    async getAll(companyId: string) {
        return await this.repository.getActiveList(companyId);
    }

    async getById(companyId: string, id: string) {
        const payroll = await this.repository.getActiveById(companyId, id);
        if (!payroll) notFound();

        return payroll;
    }

    // Payrolls open themselves: called inside the transaction that first needs one (approving
    // hours, adding an adjustment). The period comes from the company's start days and is
    // clipped against existing payrolls, so a changed schedule only shapes later periods and
    // never overlaps or leaves a gap next to a payroll that is already open.
    async ensurePayrollAt(companyId: string, at: Date, tx: Prisma.TransactionClient) {
        const existing = await this.repository.findActiveAt(companyId, at, tx);
        if (existing) return existing;

        const startDays = await this.settings.getStartDays(companyId, tx);
        const period = payrollPeriodAt(startDays, at);
        for (const other of await this.repository.listActiveOverlapping(companyId, period, tx)) {
            if (other.periodEnd <= at && other.periodEnd > period.periodStart) {
                period.periodStart = other.periodEnd;
            }
            if (other.periodStart > at && other.periodStart < period.periodEnd) {
                period.periodEnd = other.periodStart;
            }
        }

        const payroll = await this.repository.create(companyId, withWorkingHours(period), tx);
        await this.payrollEntries.createForPayroll(companyId, payroll, tx);

        return payroll;
    }

    // Like time types: the old row is deactivated and a new one takes over its entries,
    // so the previous period stays in history.
    async update(companyId: string, id: string, data: PayrollUpdateInput) {
        return await this.repository.transaction(async (tx) => {
            const current = await this.repository.getActiveById(companyId, id, tx);
            if (!current) notFound();
            if (current.status !== "OPEN") conflict(PAYROLL_MESSAGES.NOT_OPEN);

            const period = {
                periodStart: data.periodStart ?? current.periodStart,
                periodEnd: data.periodEnd ?? current.periodEnd,
            };
            validatePeriod(period);
            await this.assertNoOverlap(companyId, period, id, tx);
            if (await this.repository.hasLinkedDataOutside(companyId, id, current, period, tx)) {
                conflict(PAYROLL_MESSAGES.WOULD_UNLINK);
            }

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
            const current = await this.repository.getActiveById(companyId, id, tx);
            if (!current) notFound();
            if (current.status !== "OPEN") conflict(PAYROLL_MESSAGES.NOT_OPEN);
            if (await this.payrollEntries.hasLinkedData(companyId, id, tx)) {
                conflict(PAYROLL_MESSAGES.HAS_ENTRIES);
            }

            if (!(await this.repository.deactivate(companyId, id, tx))) notFound();
            await this.payrollEntries.deleteForPayroll(companyId, id, tx);
        });
    }

    // OPEN -> CLOSED: amounts are frozen and payments may be created.
    // Pending entries could not be approved afterwards, so they must be decided first.
    async close(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "OPEN",
            "CLOSED",
            PAYROLL_MESSAGES.NOT_CLOSABLE,
            async (tx, current) => {
                if (await this.payrollEntries.hasPendingTime(companyId, current, tx)) {
                    conflict(PAYROLL_MESSAGES.HAS_PENDING_TIME);
                }
            },
        );
    }

    // CLOSED -> OPEN, only while no payment exists apart from rejected ones: a reopened payroll
    // may change its totals, which would leave drafts or approvals above what is owed.
    async reopen(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "CLOSED",
            "OPEN",
            PAYROLL_MESSAGES.NOT_REOPENABLE,
            async (tx) => {
                if (await this.payrollEntries.hasNonRejectedPayments(companyId, id, tx)) {
                    conflict(PAYROLL_MESSAGES.NOT_REOPENABLE);
                }
            },
        );
    }

    private async move(
        companyId: string,
        id: string,
        from: PayrollStatus,
        to: PayrollStatus,
        invalidMessage: string,
        guard?: (tx: Prisma.TransactionClient, current: PayrollRow) => Promise<void>,
    ) {
        return await this.repository.transaction(async (tx) => {
            const current = await this.repository.getActiveById(companyId, id, tx);
            if (!current) notFound();
            if (current.status !== from) conflict(invalidMessage);
            if (guard) await guard(tx, current);

            if (!(await this.repository.transition(companyId, id, from, to, tx))) {
                conflict(invalidMessage);
            }

            return { ...current, status: to };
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
