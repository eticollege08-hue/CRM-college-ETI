import { HttpStatus } from "#constants/http-status.constants.js";
import { employeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";

import { PAYMENT_MESSAGES } from "./payment.constants.js";
import { paymentRepository } from "./payment.repository.js";

import type { Currency, PaymentStatus } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { PaymentRepository } from "./payment.repository.js";
import type { PaymentCreateInput, PaymentListQuery } from "./payment.types.js";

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
            { ...filter, ...(await this.managerScope(actor)) },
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

    // Payments together (except rejected ones) may not exceed what the entry owes.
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

            const paid = await this.repository.sumOpenPayments(companyId, entry.id, tx);
            if (paid.add(data.amount).greaterThan(entry.totalAmount)) {
                conflict(PAYMENT_MESSAGES.EXCEEDS_TOTAL);
            }

            return serialize(await this.repository.create(companyId, data, tx));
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

    async pay(companyId: string, id: string) {
        return await this.move(
            companyId,
            id,
            "APPROVED",
            { status: "PAID", paidAt: new Date() },
            PAYMENT_MESSAGES.NOT_PAYABLE,
        );
    }

    // Mirrors mayAccess for lists: OWNER/HR see the company, a MANAGER only direct subordinates.
    private async managerScope(actor: Actor) {
        if (actor.role === "OWNER" || actor.role === "HR") return {};
        if (actor.role !== "MANAGER") notFound();

        const manager = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!manager || manager.companyId !== actor.companyId) notFound();

        return { managerEmployeeId: manager.id };
    }

    // Missing or foreign payments are 404; a payment in another status is 409.
    private async move(
        companyId: string,
        id: string,
        from: PaymentStatus,
        data: { status: PaymentStatus; paidAt?: Date },
        invalidMessage: string,
    ) {
        return await this.repository.transaction(async (tx) => {
            if (!(await this.repository.getById(companyId, id, tx))) notFound();
            if (!(await this.repository.transition(companyId, id, from, data, tx))) {
                conflict(invalidMessage);
            }

            const updated = await this.repository.getById(companyId, id, tx);
            if (!updated) notFound();

            return serialize(updated);
        });
    }
}

export const paymentService = new PaymentService();
