import { HttpStatus } from "#constants/http-status.constants.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { ApiError } from "#utils/error.util.js";
import { dateFromDb } from "#utils/leave-accrual.util.js";
import {
    currentPayrollMonth,
    hasPayrollMonthEnded,
    payrollMonthOfDate,
} from "#utils/payroll-month.util.js";

import { PAYROLL_MESSAGES } from "./payroll.constants.js";
import { payrollRepository } from "./payroll.repository.js";

import type { Prisma } from "@prisma/client";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollRecord, PayrollRepository } from "./payroll.repository.js";

type Tx = Prisma.TransactionClient;

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, PAYROLL_MESSAGES.NOT_FOUND);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

// Month bounds go out as plain calendar days.
function serialize(payroll: PayrollRecord) {
    return {
        ...payroll,
        periodStart: dateFromDb(payroll.periodStart).toString(),
        periodEnd: dateFromDb(payroll.periodEnd).toString(),
    };
}

export class PayrollService {
    constructor(
        private readonly repository: PayrollRepository = payrollRepository,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
    ) {}

    async getAll(companyId: string) {
        return (await this.repository.getList(companyId)).map(serialize);
    }

    async getById(companyId: string, id: string) {
        const payroll = await this.repository.getById(companyId, id);
        if (!payroll) notFound();

        return serialize(payroll);
    }

    /* CALLED INSIDE OTHER MODULES' TRANSACTIONS */

    // Changes of a day's time (logging, editing, submitting) take the month's shared lock; a month
    // without a payroll yet is open.
    async assertMonthOpen(companyId: string, date: Date, tx: Tx) {
        const month = payrollMonthOfDate(date);
        const payroll = await this.repository.lockMonthShared(companyId, month.periodStart, tx);
        if (payroll && payroll.status !== "OPEN") conflict(PAYROLL_MESSAGES.MONTH_CLOSED);
    }

    // The payroll of the month containing `date`, opened on first need and held under the shared
    // lock. Opening is idempotent: a concurrent opener of the same month retries and finds this
    // one. Only the current or a past month opens, never a future one.
    async openMonth(companyId: string, date: Date, tx: Tx) {
        const month = payrollMonthOfDate(date);
        if (month.periodStart > currentPayrollMonth().periodStart) {
            conflict(PAYROLL_MESSAGES.FUTURE_MONTH);
        }

        const existing = await this.repository.lockMonthShared(companyId, month.periodStart, tx);
        if (existing) {
            if (existing.status !== "OPEN") conflict(PAYROLL_MESSAGES.MONTH_CLOSED);
            return { id: existing.id };
        }

        const payroll = await this.repository.create(companyId, month, tx);
        await this.payrollEntries.createForPayroll(companyId, payroll, tx);

        return { id: payroll.id };
    }

    /* DAILY PROCESS */

    // Opens the current month for every company, so it exists even before anything needs it.
    // Returns how many companies were processed.
    async openCurrentMonths() {
        const { periodStart } = currentPayrollMonth();
        const companyIds = await this.repository.listCompanyIds();
        for (const companyId of companyIds) {
            await this.repository.transaction(async (tx) => {
                await this.openMonth(companyId, periodStart, tx);
            });
        }

        return companyIds.length;
    }

    /* API */

    // OPEN -> CLOSED after the month has ended: amounts freeze and payments may be created.
    // Nothing may still wait for a decision; drafts that were never submitted are deleted.
    async close(companyId: string, id: string) {
        return await this.repository.transaction(async (tx) => {
            const locked = await this.repository.lockForUpdate(companyId, id, tx);
            if (!locked) notFound();
            if (locked.status !== "OPEN") conflict(PAYROLL_MESSAGES.NOT_CLOSABLE);

            const payroll = await this.repository.getById(companyId, id, tx);
            if (!payroll) notFound();
            if (!hasPayrollMonthEnded(payroll)) conflict(PAYROLL_MESSAGES.MONTH_NOT_ENDED);
            if (await this.repository.hasUnreviewedDays(companyId, payroll, tx)) {
                conflict(PAYROLL_MESSAGES.HAS_UNREVIEWED_DAYS);
            }
            if (await this.repository.hasPendingPaidLeave(companyId, payroll, tx)) {
                conflict(PAYROLL_MESSAGES.HAS_PENDING_PAID_LEAVE);
            }

            const deletedDraftDays = await this.repository.deleteDraftDays(companyId, payroll, tx);
            if (!(await this.repository.transition(companyId, id, "OPEN", "CLOSED", tx))) {
                conflict(PAYROLL_MESSAGES.NOT_CLOSABLE);
            }

            return { ...serialize(payroll), status: "CLOSED" as const, deletedDraftDays };
        });
    }

    // CLOSED -> OPEN, only while no payment commits money: a reopened payroll may change its
    // totals, which would leave payments above what is owed.
    async reopen(companyId: string, id: string) {
        return await this.repository.transaction(async (tx) => {
            const locked = await this.repository.lockForUpdate(companyId, id, tx);
            if (!locked) notFound();
            if (locked.status !== "CLOSED") conflict(PAYROLL_MESSAGES.NOT_REOPENABLE);
            if (await this.repository.hasCommittedPayments(companyId, id, tx)) {
                conflict(PAYROLL_MESSAGES.NOT_REOPENABLE);
            }
            if (!(await this.repository.transition(companyId, id, "CLOSED", "OPEN", tx))) {
                conflict(PAYROLL_MESSAGES.NOT_REOPENABLE);
            }

            const payroll = await this.repository.getById(companyId, id, tx);
            if (!payroll) notFound();

            return serialize(payroll);
        });
    }
}

export const payrollService = new PayrollService();
