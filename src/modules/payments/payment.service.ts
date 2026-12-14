import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";

import { PAYMENT_MESSAGES } from "./payment.constants.js";
import { paymentRepository } from "./payment.repository.js";

import type { Currency, PaymentStatus, Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { PaymentRepository, PaymentTransition } from "./payment.repository.js";
import type {
    PaymentCancelInput,
    PaymentCreateInput,
    PaymentListQuery,
    PaymentUpdateInput,
} from "./payment.types.js";

type PaymentRow = {
    amount: { toString(): string };
    payrollEntry: { employeeId: string; payrollId: string; currency: Currency };
};
type Actor = Pick<JWT, "userId" | "role" | "companyId">;

function serialize<T extends PaymentRow>({ payrollEntry, ...payment }: T) {
    return { ...payment, ...payrollEntry, amount: Number(payment.amount.toString()) };
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, PAYMENT_MESSAGES.NOT_FOUND);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

export class PaymentService {
    constructor(
        private readonly repository: PaymentRepository = paymentRepository,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
        private readonly userAccounts: UserAccountService = userAccountService,
    ) {}

    // Payments reveal pay, so reading follows the salary rule of employeePersonalDataService.
    async getById(actor: Actor, id: string) {
        const payment = await this.repository.getById(actor.companyId, id);
        if (!payment) notFound();

        const employee = { id: payment.payrollEntry.employeeId, companyId: actor.companyId };
        if (!(await this.personalData.mayAccess(actor, employee, "salary", "view"))) notFound();

        return serialize(payment);
    }

    async list(actor: Actor, query: PaymentListQuery) {
        const { page, limit, ...filter } = query;
        const rows = await this.repository.list(
            actor.companyId,
            { ...filter, employeeScope: await this.employeeScope(actor) },
            (page - 1) * limit,
            limit + 1,
        );

        return {
            payments: rows.slice(0, limit).map(serialize),
            hasNext: rows.length > limit,
            page,
            limit,
        };
    }

    // Payments together (except rejected and cancelled ones) may not exceed what the entry owes.
    async create(companyId: string, data: PaymentCreateInput) {
        return await this.repository.transaction(async (tx) => {
            const entry = await this.repository.getActivePayrollEntry(
                companyId,
                data.payrollEntryId,
                tx,
            );
            if (!entry) {
                throw new ApiError(HttpStatus.NOT_FOUND, PAYMENT_MESSAGES.PAYROLL_ENTRY_NOT_FOUND);
            }
            // Amounts are final only once the payroll is closed.
            if (entry.payroll.status !== "CLOSED") conflict(PAYMENT_MESSAGES.PAYROLL_NOT_CLOSED);

            const paid = await this.repository.sumOpenPayments(companyId, entry.id, tx);
            if (paid.add(data.amount).greaterThan(entry.totalAmount)) {
                conflict(PAYMENT_MESSAGES.EXCEEDS_TOTAL);
            }

            return serialize(await this.repository.create(companyId, data, tx));
        });
    }

    // A mistaken draft can be corrected; the entry total still bounds all non-rejected payments.
    async updateDraft(companyId: string, id: string, { amount }: PaymentUpdateInput) {
        return await this.repository.transaction(async (tx) => {
            const payment = await this.repository.getById(companyId, id, tx);
            if (!payment) notFound();
            if (payment.status !== "DRAFT") conflict(PAYMENT_MESSAGES.NOT_EDITABLE);

            const entry = await this.repository.getActivePayrollEntry(
                companyId,
                payment.payrollEntryId,
                tx,
            );
            if (!entry) notFound();
            if (entry.payroll.status !== "CLOSED") conflict(PAYMENT_MESSAGES.PAYROLL_NOT_CLOSED);

            const others = await this.repository.sumOpenPayments(companyId, entry.id, tx, id);
            if (others.add(amount).greaterThan(entry.totalAmount)) {
                conflict(PAYMENT_MESSAGES.EXCEEDS_TOTAL);
            }
            if (!(await this.repository.updateDraftAmount(companyId, id, amount, tx))) {
                conflict(PAYMENT_MESSAGES.NOT_EDITABLE);
            }

            const updated = await this.repository.getById(companyId, id, tx);
            if (!updated) notFound();

            return serialize(updated);
        });
    }

    async deleteDraft(companyId: string, id: string) {
        await this.repository.transaction(async (tx) => {
            const payment = await this.repository.getById(companyId, id, tx);
            if (!payment) notFound();
            if (!(await this.repository.deleteDraft(companyId, id, tx))) {
                conflict(PAYMENT_MESSAGES.NOT_EDITABLE);
            }
        });
    }

    async submit(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "DRAFT",
            { status: "PENDING" },
            PAYMENT_MESSAGES.NOT_SUBMITTABLE,
        );
    }

    async approve(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "PENDING",
            { status: "APPROVED" },
            PAYMENT_MESSAGES.NOT_REVIEWABLE,
        );
    }

    async reject(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "PENDING",
            { status: "REJECTED" },
            PAYMENT_MESSAGES.NOT_REVIEWABLE,
        );
    }

    // The payment that settles the last open amount also marks its payroll PAID.
    async pay(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "APPROVED",
            { status: "PAID", paidAt: new Date() },
            PAYMENT_MESSAGES.NOT_PAYABLE,
            async (tx, payrollId) => {
                if (await this.payrollEntries.isFullyPaid(companyId, payrollId, tx)) {
                    await this.repository.markPayrollPaid(companyId, payrollId, tx);
                }
            },
        );
    }

    // An approved payment that will not be paid out. It stops reserving the entry total, so a
    // replacement can be created. Racing with pay, whichever commits second gets 409.
    async cancel(actor: Actor, id: string, { cancelReason }: PaymentCancelInput) {
        const author = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!author || author.companyId !== actor.companyId) notFound();

        return await this.move(
            actor.companyId,
            id,
            "APPROVED",
            {
                status: "CANCELLED",
                cancelReason,
                cancelledById: author.id,
                cancelledAt: new Date(),
            },
            PAYMENT_MESSAGES.NOT_CANCELLABLE,
        );
    }

    // Same rule as mayAccess, applied in the query so pagination stays correct.
    private async employeeScope(actor: Actor) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        return salaryScopeWhere(scope);
    }

    // Missing or foreign payments are 404; a payment in another status is 409.
    private async move(
        companyId: string,
        id: string,
        from: PaymentStatus,
        data: PaymentTransition,
        invalidMessage: string,
        after?: (tx: Prisma.TransactionClient, payrollId: string) => Promise<void>,
    ) {
        return await this.repository.transaction(async (tx) => {
            if (!(await this.repository.getById(companyId, id, tx))) notFound();
            if (!(await this.repository.transition(companyId, id, from, data, tx))) {
                conflict(invalidMessage);
            }

            const updated = await this.repository.getById(companyId, id, tx);
            if (!updated) notFound();
            if (after) await after(tx, updated.payrollEntry.payrollId);

            return serialize(updated);
        });
    }
}

export const paymentService = new PaymentService();
