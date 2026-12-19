import { paymentService } from "#modules/payments/payment.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { workDayService } from "#modules/work-days/work-day.service.js";
import { localDate, todayLocal } from "#utils/leave-accrual.util.js";

import {
    PAYMENT_STATUS_LABELS,
    PAYMENT_TAB_STATUSES,
    PAYMENTS_PAGE_SIZE,
    PAYROLL_MONTH_MANAGERS,
    PAYROLL_STATUS_LABELS,
} from "./payroll-ssr.constants.js";

import type { Currency, PaymentStatus } from "@prisma/client";
import type { JWT } from "#types/common.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;

export type PaymentsPageQuery = {
    status: PaymentStatus;
    payrollId?: string;
    employeeId?: string;
    page: number;
};

// "2026-11-01" → "November 2026"; the day is a calendar date, so UTC keeps it in its month.
export function monthLabel(periodStart: string) {
    return new Date(`${periodStart}T00:00:00.000Z`).toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });
}

// Templates call it as money(amount, currency): "USD 1,234.50".
export function formatMoney(amount: number, currency: string) {
    const value = amount.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });

    return `${currency} ${value}`;
}

// Sums per currency: entries of one month may be paid in different currencies.
function totalsByCurrency(
    entries: {
        currency: Currency;
        totalAmount: number;
        paidAmount: number;
        reservedAmount: number;
        remainingAmount: number;
    }[],
) {
    const totals = new Map<
        Currency,
        {
            currency: Currency;
            totalAmount: number;
            paidAmount: number;
            reservedAmount: number;
            remainingAmount: number;
        }
    >();
    for (const entry of entries) {
        const current = totals.get(entry.currency) ?? {
            currency: entry.currency,
            totalAmount: 0,
            paidAmount: 0,
            reservedAmount: 0,
            remainingAmount: 0,
        };
        // Cents keep float noise out of the sums of two-decimal amounts.
        const add = (a: number, b: number) => Math.round(a * 100 + b * 100) / 100;
        totals.set(entry.currency, {
            currency: entry.currency,
            totalAmount: add(current.totalAmount, Math.max(entry.totalAmount, 0)),
            paidAmount: add(current.paidAmount, entry.paidAmount),
            reservedAmount: add(current.reservedAmount, entry.reservedAmount),
            remainingAmount: add(current.remainingAmount, entry.remainingAmount),
        });
    }

    // A currency with nothing owed or paid only adds noise.
    return [...totals.values()]
        .filter(({ totalAmount, paidAmount }) => totalAmount !== 0 || paidAmount !== 0)
        .sort((a, b) => a.currency.localeCompare(b.currency));
}

const STATE_ORDER: Record<string, number> = { unpaid: 0, partial: 1, paid: 2, nothing: 3 };

function paymentState(entry: {
    totalAmount: number;
    paidAmount: number;
    remainingAmount: number;
    reservedAmount: number;
}) {
    if (entry.totalAmount <= 0) return { key: "nothing", label: "Nothing to pay" };
    if (entry.remainingAmount === 0 && entry.reservedAmount === 0) {
        return { key: "paid", label: "Paid" };
    }
    if (entry.paidAmount > 0 || entry.reservedAmount > 0) {
        return { key: "partial", label: "In progress" };
    }

    return { key: "unpaid", label: "Not paid" };
}

// A MANAGER sees their own pay next to the subordinates' but may only act on the latter
// (the salary edit rule); OWNER and HR act on everyone. Returns the employee to leave out.
async function ownEmployeeId(actor: Actor) {
    if (PAYROLL_MONTH_MANAGERS.includes(actor.role)) return null;
    const employee = await userAccountService.getEmployeeByAccountId(actor.userId);

    return employee?.id ?? null;
}

export const payrollPageService = {
    async payrolls(actor: Actor) {
        const [payrolls, summaries] = await Promise.all([
            payrollService.getAll(actor.companyId),
            payrollEntryService.summarizeByPayroll(actor),
        ]);
        const today = todayLocal().toString();
        const canManageMonths = PAYROLL_MONTH_MANAGERS.includes(actor.role);

        return {
            money: formatMoney,
            canManageMonths,
            months: payrolls.map((payroll) => {
                const summary = summaries.get(payroll.id);
                return {
                    id: payroll.id,
                    label: monthLabel(payroll.periodStart),
                    periodStart: payroll.periodStart,
                    status: payroll.status,
                    statusLabel: PAYROLL_STATUS_LABELS[payroll.status],
                    workingHours: payroll.workingHours,
                    entries: summary?.entries ?? 0,
                    totals: summary?.totals ?? [],
                    // The server repeats every check; these only decide which buttons to show.
                    canClose:
                        canManageMonths && payroll.status === "OPEN" && payroll.periodEnd <= today,
                    canReopen: canManageMonths && payroll.status === "CLOSED",
                };
            }),
        };
    },

    async payrollMonth(actor: Actor, id: string) {
        const payroll = await payrollService.getById(actor.companyId, id);
        const [rows, ownId] = await Promise.all([
            payrollEntryService.listByPayroll(actor, id),
            ownEmployeeId(actor),
        ]);
        // What still needs paying comes first; the repository already orders by name within.
        const entries = rows
            .map((entry) => ({
                ...entry,
                state: paymentState(entry),
                canAct: entry.employeeId !== ownId,
            }))
            .sort((a, b) => STATE_ORDER[a.state.key] - STATE_ORDER[b.state.key]);
        const today = todayLocal().toString();
        const canManageMonths = PAYROLL_MONTH_MANAGERS.includes(actor.role);

        return {
            money: formatMoney,
            payroll: {
                ...payroll,
                label: monthLabel(payroll.periodStart),
                statusLabel: PAYROLL_STATUS_LABELS[payroll.status],
            },
            entries,
            totals: totalsByCurrency(entries),
            // Payments are created only for a closed month.
            canCreatePayments: payroll.status === "CLOSED",
            canClose: canManageMonths && payroll.status === "OPEN" && payroll.periodEnd <= today,
            canReopen: canManageMonths && payroll.status === "CLOSED",
        };
    },

    async payments(actor: Actor, query: PaymentsPageQuery) {
        const { status, payrollId, employeeId, page } = query;
        const filter = { payrollId, employeeId };
        const [result, counts, payrolls, employees, ownId] = await Promise.all([
            paymentService.list(actor, { ...filter, status, page, limit: PAYMENTS_PAGE_SIZE }),
            paymentService.countByStatus(actor, filter),
            payrollService.getAll(actor.companyId),
            workDayService.listViewableEmployees(actor),
            ownEmployeeId(actor),
        ]);

        const params = new URLSearchParams();
        if (payrollId) params.set("payrollId", payrollId);
        if (employeeId) params.set("employeeId", employeeId);
        const tabQuery = (tabStatus: PaymentStatus) => {
            const tabParams = new URLSearchParams(params);
            tabParams.set("status", tabStatus);
            return tabParams.toString();
        };
        const pageParams = new URLSearchParams(params);
        pageParams.set("status", status);

        return {
            money: formatMoney,
            status,
            statusLabel: PAYMENT_STATUS_LABELS[status],
            tabs: PAYMENT_TAB_STATUSES.map((tabStatus) => ({
                status: tabStatus,
                label: PAYMENT_STATUS_LABELS[tabStatus],
                count: counts[tabStatus] ?? 0,
                query: tabQuery(tabStatus),
                isActive: tabStatus === status,
            })),
            payments: result.payments.map((payment) => ({
                ...payment,
                periodLabel: monthLabel(payment.periodStart),
                statusLabel: PAYMENT_STATUS_LABELS[payment.status],
                // Kyiv calendar days, like every other date of the payroll.
                paidOn: payment.paidAt ? localDate(payment.paidAt).toString() : null,
                createdOn: localDate(payment.createdAt).toString(),
                canAct: payment.employeeId !== ownId,
            })),
            filters: {
                payrollId: payrollId ?? "",
                employeeId: employeeId ?? "",
                months: payrolls.map((payroll) => ({
                    id: payroll.id,
                    label: monthLabel(payroll.periodStart),
                })),
                employees,
                selectedEmployee: employees.find((employee) => employee.id === employeeId) ?? null,
            },
            pagination: {
                page,
                hasPrevious: page > 1,
                hasNext: result.hasNext,
                query: pageParams.toString(),
            },
        };
    },
};
