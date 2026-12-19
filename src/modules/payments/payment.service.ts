import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { notificationsService } from "#modules/notifications/notifications.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";

import { PAYMENT_MESSAGES, PAYMENT_NOTIFICATIONS } from "./payment.constants.js";
import { paymentRepository } from "./payment.repository.js";

import type { Currency, PaymentStatus, PayrollStatus, Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { NotificationsService } from "#modules/notifications/notifications.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { PaymentRepository, PaymentTransition } from "./payment.repository.js";
import type {
    PaymentCancelInput,
    PaymentCreateInput,
    PaymentListQuery,
    PaymentRejectInput,
    PaymentUpdateInput,
} from "./payment.types.js";

type DecimalLike = { toString(): string };
type PaymentRow = {
    id: string;
    amount: DecimalLike;
    payrollEntry: {
        employeeId: string;
        payrollId: string;
        currency: Currency;
        totalAmount: DecimalLike;
        employee: { fullName: string | null; position: string | null };
        payroll: { periodStart: Date; status: PayrollStatus };
    };
};
type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type Tx = Prisma.TransactionClient;
type PaymentRecord = NonNullable<Awaited<ReturnType<PaymentRepository["getById"]>>>;

const toNumber = (value: DecimalLike) => Number(value.toString());

function serialize<T extends PaymentRow>({ payrollEntry, ...payment }: T) {
    const { employee, payroll, totalAmount, ...entry } = payrollEntry;

    return {
        ...payment,
        ...entry,
        amount: toNumber(payment.amount),
        entryTotalAmount: toNumber(totalAmount),
        employeeName: employee.fullName,
        employeePosition: employee.position,
        periodStart: payroll.periodStart.toISOString().slice(0, 10),
        payrollStatus: payroll.status,
    };
}

function formatAmount({ amount, payrollEntry }: PaymentRow) {
    const value = toNumber(amount).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });

    return `${payrollEntry.currency} ${value}`;
}

function formatPeriod(periodStart: Date) {
    return periodStart.toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });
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
        private readonly notifications: NotificationsService = notificationsService,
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

    // Counts per status under the same filters and scope as list, for the queue tabs.
    async countByStatus(actor: Actor, filter: Omit<PaymentListQuery, "status" | "page" | "limit">) {
        const rows = await this.repository.countByStatus(actor.companyId, {
            ...filter,
            employeeScope: await this.employeeScope(actor),
        });

        const counts: Partial<Record<PaymentStatus, number>> = {};
        for (const { status, count } of rows) counts[status] = count;

        return counts;
    }

    // Payments together (except rejected and cancelled ones) may not exceed what the entry owes.
    async create(actor: Actor, data: PaymentCreateInput) {
        const { companyId } = actor;
        return await this.repository.transaction(async (tx) => {
            const entry = await this.repository.getActivePayrollEntry(
                companyId,
                data.payrollEntryId,
                tx,
            );
            if (!entry || !(await this.mayManage(actor, entry.employeeId))) {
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
    async updateDraft(actor: Actor, id: string, { amount }: PaymentUpdateInput) {
        const { companyId } = actor;
        return await this.repository.transaction(async (tx) => {
            const payment = await this.getManaged(actor, id, tx);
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

    async deleteDraft(actor: Actor, id: string) {
        await this.repository.transaction(async (tx) => {
            await this.getManaged(actor, id, tx);
            if (!(await this.repository.deleteDraft(actor.companyId, id, tx))) {
                conflict(PAYMENT_MESSAGES.NOT_EDITABLE);
            }
        });
    }

    // Everyone who may review the payment learns it is waiting, except the one who submitted it.
    async submit(actor: Actor, id: string) {
        return await this.move(
            actor,
            id,
            "DRAFT",
            { status: "PENDING" },
            PAYMENT_MESSAGES.NOT_SUBMITTABLE,
            async (tx, payment) => {
                const recipients = await this.repository.getReviewerAccountIds(
                    actor.companyId,
                    payment.payrollEntry.employeeId,
                    tx,
                );
                await this.notify(actor, tx, payment, recipients, {
                    type: "payment.submitted",
                    title: PAYMENT_NOTIFICATIONS.SUBMITTED_TITLE,
                    body: PAYMENT_NOTIFICATIONS.SUBMITTED_BODY(
                        this.employeeName(payment),
                        formatAmount(payment),
                    ),
                });
            },
        );
    }

    async approve(actor: Actor, id: string) {
        return await this.move(
            actor,
            id,
            "PENDING",
            { status: "APPROVED" },
            PAYMENT_MESSAGES.NOT_REVIEWABLE,
        );
    }

    // The reason goes to the other reviewers, so whoever prepared the payment can fix it.
    async reject(actor: Actor, id: string, { rejectReason }: PaymentRejectInput) {
        const author = await this.getActorEmployee(actor);

        return await this.move(
            actor,
            id,
            "PENDING",
            {
                status: "REJECTED",
                rejectReason,
                rejectedById: author.id,
                rejectedAt: new Date(),
            },
            PAYMENT_MESSAGES.NOT_REVIEWABLE,
            async (tx, payment) => {
                const recipients = await this.repository.getReviewerAccountIds(
                    actor.companyId,
                    payment.payrollEntry.employeeId,
                    tx,
                );
                await this.notify(actor, tx, payment, recipients, {
                    type: "payment.rejected",
                    title: PAYMENT_NOTIFICATIONS.REJECTED_TITLE,
                    body: PAYMENT_NOTIFICATIONS.REJECTED_BODY(
                        this.employeeName(payment),
                        formatAmount(payment),
                        rejectReason,
                    ),
                });
            },
        );
    }

    // The payment that settles the last open amount also marks its payroll PAID; the employee is
    // told the money is on its way.
    async pay(actor: Actor, id: string) {
        return await this.move(
            actor,
            id,
            "APPROVED",
            { status: "PAID", paidAt: new Date() },
            PAYMENT_MESSAGES.NOT_PAYABLE,
            async (tx, payment) => {
                const { companyId } = actor;
                const { payrollId, employeeId, payroll } = payment.payrollEntry;
                if (await this.payrollEntries.isFullyPaid(companyId, payrollId, tx)) {
                    await this.repository.markPayrollPaid(companyId, payrollId, tx);
                }
                const recipients = await this.repository.getEmployeeAccountIds(
                    companyId,
                    employeeId,
                    tx,
                );
                await this.notify(actor, tx, payment, recipients, {
                    type: "payment.paid",
                    title: PAYMENT_NOTIFICATIONS.PAID_TITLE,
                    body: PAYMENT_NOTIFICATIONS.PAID_BODY(
                        formatAmount(payment),
                        formatPeriod(payroll.periodStart),
                    ),
                    targetPath: "/salary",
                });
            },
        );
    }

    // An approved payment that will not be paid out. It stops reserving the entry total, so a
    // replacement can be created. Racing with pay, whichever commits second gets 409.
    async cancel(actor: Actor, id: string, { cancelReason }: PaymentCancelInput) {
        const author = await this.getActorEmployee(actor);

        return await this.move(
            actor,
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

    // OWNER/HR manage every payment of the company; a MANAGER only those of direct subordinates
    // (the salary edit rule), never their own.
    private async mayManage(actor: Actor, employeeId: string) {
        return await this.personalData.mayAccess(
            actor,
            { id: employeeId, companyId: actor.companyId },
            "salary",
            "edit",
        );
    }

    // Payments the actor may not manage are indistinguishable from missing ones.
    private async getManaged(actor: Actor, id: string, tx: Tx) {
        const payment = await this.repository.getById(actor.companyId, id, tx);
        if (!payment || !(await this.mayManage(actor, payment.payrollEntry.employeeId))) {
            notFound();
        }

        return payment;
    }

    private async getActorEmployee(actor: Actor) {
        const author = await this.userAccounts.getEmployeeByAccountId(actor.userId);
        if (!author || author.companyId !== actor.companyId) notFound();

        return author;
    }

    private employeeName(payment: PaymentRow) {
        return payment.payrollEntry.employee.fullName ?? PAYMENT_NOTIFICATIONS.UNNAMED_EMPLOYEE;
    }

    // Written in the transaction of the change, so a rolled back change notifies nobody.
    // Nobody is told about their own action.
    private async notify(
        actor: Actor,
        tx: Tx,
        payment: PaymentRow,
        recipients: string[],
        message: {
            type: "payment.submitted" | "payment.rejected" | "payment.paid";
            title: string;
            body: string;
            targetPath?: string;
        },
    ) {
        const recipientAccountIds = recipients.filter((id) => id !== actor.userId);
        if (!recipientAccountIds.length) return;

        await this.notifications.notify(
            {
                companyId: actor.companyId,
                recipientAccountIds,
                payload: { paymentId: payment.id },
                targetPath: PAYMENT_NOTIFICATIONS.TARGET_PATH,
                ...message,
            },
            tx,
        );
    }

    // Same rule as mayAccess, applied in the query so pagination stays correct.
    private async employeeScope(actor: Actor) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        return salaryScopeWhere(scope);
    }

    // Missing, foreign or unmanageable payments are 404; a payment in another status is 409.
    private async move(
        actor: Actor,
        id: string,
        from: PaymentStatus,
        data: PaymentTransition,
        invalidMessage: string,
        after?: (tx: Tx, payment: PaymentRecord) => Promise<void>,
    ) {
        const { companyId } = actor;
        return await this.repository.transaction(async (tx) => {
            await this.getManaged(actor, id, tx);
            if (!(await this.repository.transition(companyId, id, from, data, tx))) {
                conflict(invalidMessage);
            }

            const updated = await this.repository.getById(companyId, id, tx);
            if (!updated) notFound();
            if (after) await after(tx, updated);

            return serialize(updated);
        });
    }
}

export const paymentService = new PaymentService();
