import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";

import {
    SALARY_DEFAULT_CURRENCY,
    SALARY_PAGE_SIZE,
    SALARY_PAYOUT_STATUSES,
    SALARY_TRANSACTION_TYPES,
} from "./salary-ssr.constants.js";

import type { JWT } from "#types/common.types.js";

type SalaryTransactionType =
    (typeof SALARY_TRANSACTION_TYPES)[keyof typeof SALARY_TRANSACTION_TYPES];

type SalaryTransaction = {
    id: string;
    date: string;
    type: SalaryTransactionType;
    // Integer cents keep sums exact; withdrawals are stored as positive amounts.
    amountCents: number;
    currency: string;
    hoursWorked: number | null;
};

type PayrollAdjustment = { date: string; amountCents: number };

type PayrollPeriod = {
    periodStart: string;
    // Date of the last payment once the month is fully paid; null while it is still unpaid.
    payDate: string | null;
    // The current month is still being worked: its figures are accrued to date, not final.
    isOngoing: boolean;
    hourlyRateCents: number;
    normHours: number;
    hoursWorked: number;
    overtimeHours: number;
    baseCents: number;
    overtimeRateCents: number;
    overtimeCents: number;
    bonuses: PayrollAdjustment[];
    fines: PayrollAdjustment[];
    currency: string;
};

export type SalaryPageQuery = {
    from?: string;
    to?: string;
    page: number;
};

const amountFormatter = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
});
const monthFormatter = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
});

const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (year: number, monthIndex: number, day: number) =>
    `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
const daysInMonth = (year: number, monthIndex: number) =>
    new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
const toUtcDate = (isoDate: string) => {
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day));
};

const formatDate = (isoDate: string) => dateFormatter.format(toUtcDate(isoDate));
const formatMonth = (isoDate: string) => monthFormatter.format(toUtcDate(isoDate));
const formatMoney = (cents: number, currency: string) =>
    `${amountFormatter.format(Math.abs(cents) / 100)} ${currency}`;
const formatAmount = (cents: number, currency: string) =>
    `${cents < 0 ? "−" : "+"}${formatMoney(cents, currency)}`;
const sumCents = (items: PayrollAdjustment[]) =>
    items.reduce((sum, { amountCents }) => sum + amountCents, 0);

type OwnHistory = Awaited<ReturnType<typeof payrollEntryService.getOwnHistory>>;
type Actor = Pick<JWT, "userId" | "role" | "companyId">;

const toCents = (amount: number) => Math.round(amount * 100);
const toHours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

// Maps stored payroll entries onto the page's model. Rows with a multiplier above 1 are overtime
// (that is how work time types mark it), everything else — time and paid leave — is base pay.
const toPayrollPeriods = (history: OwnHistory, today: string): PayrollPeriod[] => {
    const currentMonthStart = `${today.slice(0, 7)}-01`;

    return history.map((entry) => {
        const base = entry.rows.filter((row) => row.multiplier <= 1);
        const overtime = entry.rows.filter((row) => row.multiplier > 1);
        const sumMinutes = (rows: typeof base) => rows.reduce((sum, row) => sum + row.minutes, 0);
        const sumCentsOf = (rows: typeof base) =>
            rows.reduce((sum, row) => sum + toCents(row.amount), 0);
        const baseMinutes = sumMinutes(base);
        const overtimeMinutes = sumMinutes(overtime);
        const overtimeCents = sumCentsOf(overtime);
        const adjustments = (type: "BONUS" | "DEDUCTION") =>
            entry.adjustments
                .filter((item) => item.type === type)
                .map(({ date, amount }) => ({ date, amountCents: toCents(amount) }))
                .sort((a, b) => a.date.localeCompare(b.date));
        const paidCents = entry.payments.reduce((sum, { amount }) => sum + toCents(amount), 0);
        const isPaid = entry.payments.length > 0 && paidCents >= toCents(entry.totalAmount);
        const lastRate = entry.rows.at(-1)?.hourlyRate ?? 0;

        return {
            periodStart: entry.periodStart,
            payDate: isPaid
                ? (entry.payments
                      .map(({ date }) => date)
                      .sort()
                      .at(-1) ?? null)
                : null,
            isOngoing: entry.periodStart === currentMonthStart,
            hourlyRateCents: toCents(lastRate),
            normHours: entry.workingHours,
            hoursWorked: toHours(baseMinutes + overtimeMinutes),
            overtimeHours: toHours(overtimeMinutes),
            baseCents: sumCentsOf(base),
            overtimeRateCents:
                overtimeMinutes > 0 ? Math.round(overtimeCents / (overtimeMinutes / 60)) : 0,
            overtimeCents,
            bonuses: adjustments("BONUS"),
            fines: adjustments("DEDUCTION"),
            currency: entry.currency,
        };
    });
};

const loadPeriods = async (actor: Actor, today: string) =>
    toPayrollPeriods(await payrollEntryService.getOwnHistory(actor), today);

// Totals sum amounts across months, so they are shown in the currency of the latest month.
const currencyOf = (periods: PayrollPeriod[]) =>
    periods.at(-1)?.currency ?? SALARY_DEFAULT_CURRENCY;

// The changes list shows each salary when it is paid and each bonus/fine on the day it happened.
const toTransactions = (periods: PayrollPeriod[]): SalaryTransaction[] =>
    periods.flatMap((period) => {
        const transactions: SalaryTransaction[] = [];
        if (period.payDate) {
            transactions.push({
                id: `${period.payDate}-salary`,
                date: period.payDate,
                type: SALARY_TRANSACTION_TYPES.SALARY,
                amountCents: period.baseCents + period.overtimeCents,
                currency: period.currency,
                hoursWorked: period.hoursWorked,
            });
        }
        const adjustment =
            (type: SalaryTransactionType) =>
            ({ date, amountCents }: PayrollAdjustment, index: number) => ({
                id: `${date}-${type.key}-${period.periodStart}-${index}`,
                date,
                type,
                amountCents,
                currency: period.currency,
                hoursWorked: null,
            });
        return [
            ...transactions,
            ...period.bonuses.map(adjustment(SALARY_TRANSACTION_TYPES.BONUS)),
            ...period.fines.map(adjustment(SALARY_TRANSACTION_TYPES.FINE)),
        ];
    });

const resolveRange = (query: SalaryPageQuery, today: string) => {
    const [year, month] = today.split("-").map(Number);
    const monthFrom = toIsoDate(year, month - 1, 1);
    const monthTo = toIsoDate(year, month - 1, daysInMonth(year, month - 1));
    const from = query.from ?? monthFrom;
    const to = query.to ?? monthTo;
    // A reversed range is treated as the same period instead of an empty result.
    const [rangeFrom, rangeTo] = from <= to ? [from, to] : [to, from];

    return {
        from: rangeFrom,
        to: rangeTo,
        isCurrentMonth: rangeFrom === monthFrom && rangeTo === monthTo,
    };
};

const paginate = <T>(items: T[], page: number, params: Record<string, string>) => {
    const pagesQuantity = Math.max(1, Math.ceil(items.length / SALARY_PAGE_SIZE));
    const currentPage = Math.min(page, pagesQuantity);
    const offset = (currentPage - 1) * SALARY_PAGE_SIZE;
    const queryFor = (target: number) =>
        `?${new URLSearchParams({ ...params, page: String(target) }).toString()}`;
    const visible = new Set([1, pagesQuantity, currentPage - 1, currentPage, currentPage + 1]);
    const pages: { number: number | null; query: string | null; isCurrent: boolean }[] = [];

    for (let target = 1; target <= pagesQuantity; target += 1) {
        if (visible.has(target)) {
            pages.push({
                number: target,
                query: queryFor(target),
                isCurrent: target === currentPage,
            });
        } else if (pages.at(-1)?.number !== null) {
            pages.push({ number: null, query: null, isCurrent: false });
        }
    }

    return {
        items: items.slice(offset, offset + SALARY_PAGE_SIZE),
        pagination: {
            currentPage,
            pagesQuantity,
            pages,
            prevQuery: currentPage > 1 ? queryFor(currentPage - 1) : null,
            nextQuery: currentPage < pagesQuantity ? queryFor(currentPage + 1) : null,
        },
    };
};

// Server-local calendar day decides what "today" and "current month" are.
const toToday = (now: Date) => toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());

const toPayout = (period: PayrollPeriod) => {
    const { currency } = period;
    const bonusesCents = sumCents(period.bonuses);
    const finesCents = sumCents(period.fines);
    const totalCents = period.baseCents + period.overtimeCents + bonusesCents - finesCents;
    const { payDate } = period;
    const adjustment = (sign: 1 | -1) => (item: PayrollAdjustment) => ({
        dateLabel: formatDate(item.date),
        amount: formatAmount(sign * item.amountCents, currency),
    });

    return {
        id: period.periodStart,
        payDate,
        payDateLabel: payDate ? formatDate(payDate) : "Not paid yet",
        periodLabel: formatMonth(period.periodStart),
        amount: formatMoney(totalCents, currency),
        isNegative: totalCents < 0,
        status: payDate ? SALARY_PAYOUT_STATUSES.PAID : SALARY_PAYOUT_STATUSES.UPCOMING,
        isOngoing: period.isOngoing,
        details: {
            hourlyRate: `${formatMoney(period.hourlyRateCents, currency)} / h`,
            hoursWorked: period.hoursWorked,
            normHours: period.normHours,
            baseHours: period.hoursWorked - period.overtimeHours,
            base: formatMoney(period.baseCents, currency),
            overtimeHours: period.overtimeHours,
            overtimeRate: `${formatMoney(period.overtimeRateCents, currency)} / h`,
            overtime: formatMoney(period.overtimeCents, currency),
            bonusesTotal: formatAmount(bonusesCents, currency),
            bonuses: period.bonuses.map(adjustment(1)),
            finesTotal: formatAmount(-finesCents, currency),
            fines: period.fines.map(adjustment(-1)),
            total: formatMoney(totalCents, currency),
        },
    };
};

export const salaryPageService = {
    async getChangesList(actor: Actor, query: SalaryPageQuery, now: Date = new Date()) {
        const today = toToday(now);
        const range = resolveRange(query, today);
        const periods = await loadPeriods(actor, today);
        const transactions = toTransactions(periods)
            .filter((transaction) => transaction.date >= range.from && transaction.date <= range.to)
            .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
        const totalCents = transactions.reduce(
            (sum, { type, amountCents }) => sum + (type.isWithdrawal ? -amountCents : amountCents),
            0,
        );
        const { items, pagination } = paginate(transactions, query.page, {
            from: range.from,
            to: range.to,
        });

        return {
            range,
            total: {
                amount: formatAmount(totalCents, currencyOf(periods)),
                isNegative: totalCents < 0,
            },
            transactionsCount: transactions.length,
            transactions: items.map((transaction) => ({
                id: transaction.id,
                date: transaction.date,
                dateLabel: formatDate(transaction.date),
                typeKey: transaction.type.key,
                typeLabel: transaction.type.label,
                hoursWorked: transaction.hoursWorked,
                amount: formatAmount(
                    transaction.type.isWithdrawal
                        ? -transaction.amountCents
                        : transaction.amountCents,
                    transaction.currency,
                ),
                isWithdrawal: transaction.type.isWithdrawal,
            })),
            pagination,
        };
    },

    async getHistory(actor: Actor, page: number, now: Date = new Date()) {
        const payouts = (await loadPeriods(actor, toToday(now)))
            .reverse()
            .map((period) => toPayout(period));
        const { items, pagination } = paginate(payouts, page, {});

        return { payoutsCount: payouts.length, payouts: items, pagination };
    },

    async getYearlyTable(actor: Actor, requestedYear?: number, now: Date = new Date()) {
        const periods = await loadPeriods(actor, toToday(now));
        const currency = currencyOf(periods);
        const yearOf = (period: PayrollPeriod) => Number(period.periodStart.slice(0, 4));
        const years = [...new Set(periods.map(yearOf))];
        // An unknown or missing year shows the latest one, like the other views default to "now".
        const year =
            requestedYear !== undefined && years.includes(requestedYear)
                ? requestedYear
                : years[years.length - 1];
        const yearPeriods = periods.filter((period) => yearOf(period) === year);
        const sum = (pick: (period: PayrollPeriod) => number) =>
            yearPeriods.reduce((total, period) => total + pick(period), 0);
        const totalOf = (period: PayrollPeriod) =>
            period.baseCents +
            period.overtimeCents +
            sumCents(period.bonuses) -
            sumCents(period.fines);
        const yearQuery = (target: number) =>
            years.includes(target) ? `?${new URLSearchParams({ year: String(target) })}` : null;

        return {
            year,
            prevYearQuery: yearQuery(year - 1),
            nextYearQuery: yearQuery(year + 1),
            rows: yearPeriods.map((period) => {
                const totalCents = totalOf(period);
                return {
                    id: period.periodStart,
                    monthLabel: formatMonth(period.periodStart),
                    isOngoing: period.isOngoing,
                    hoursWorked: period.hoursWorked,
                    normHours: period.normHours,
                    overtimeHours: period.overtimeHours,
                    hourlyRate: formatMoney(period.hourlyRateCents, period.currency),
                    base: formatMoney(period.baseCents, period.currency),
                    overtime: formatMoney(period.overtimeCents, period.currency),
                    bonuses: formatAmount(sumCents(period.bonuses), period.currency),
                    hasBonuses: period.bonuses.length > 0,
                    fines: formatAmount(-sumCents(period.fines), period.currency),
                    hasFines: period.fines.length > 0,
                    total: formatMoney(totalCents, period.currency),
                    isNegative: totalCents < 0,
                    status: period.payDate
                        ? SALARY_PAYOUT_STATUSES.PAID
                        : SALARY_PAYOUT_STATUSES.UPCOMING,
                };
            }),
            totals: {
                hoursWorked: sum((period) => period.hoursWorked),
                normHours: sum((period) => period.normHours),
                overtimeHours: sum((period) => period.overtimeHours),
                base: formatMoney(
                    sum((period) => period.baseCents),
                    currency,
                ),
                overtime: formatMoney(
                    sum((period) => period.overtimeCents),
                    currency,
                ),
                bonuses: formatAmount(
                    sum((period) => sumCents(period.bonuses)),
                    currency,
                ),
                fines: formatAmount(-sum((period) => sumCents(period.fines)), currency),
                total: formatMoney(sum(totalOf), currency),
                paid: formatMoney(
                    sum((period) => (period.payDate ? totalOf(period) : 0)),
                    currency,
                ),
                hasUnpaid: yearPeriods.some((period) => !period.payDate),
            },
        };
    },
};
