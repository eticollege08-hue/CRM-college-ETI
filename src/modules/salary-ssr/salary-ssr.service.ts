import {
    SALARY_MOCK_CURRENCY,
    SALARY_MOCK_HISTORY_MONTHS,
    SALARY_MOCK_OVERTIME_MULTIPLIER,
    SALARY_MOCK_PAY_DAY,
    SALARY_MOCK_WORKDAY_HOURS,
    SALARY_PAGE_SIZE,
    SALARY_PAYOUT_STATUSES,
    SALARY_TRANSACTION_TYPES,
} from "./salary-ssr.constants.js";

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
    payDate: string;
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

const DAY_MS = 24 * 60 * 60 * 1000;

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

const countWorkdays = (year: number, monthIndex: number, lastDay: number) => {
    let workdays = 0;
    for (let day = 1; day <= lastDay; day += 1) {
        const weekDay = new Date(Date.UTC(year, monthIndex, day)).getUTCDay();
        if (weekDay !== 0 && weekDay !== 6) workdays += 1;
    }
    return workdays;
};

// Deterministic PRNG: the same account always sees the same mock history between reloads.
const createRandom = (seedText: string) => {
    let seed = 0;
    for (const char of seedText) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) | 0;
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
};

/**
 * Mock payroll until the payroll API exists: hourly rate (raised once a year), hours against the
 * workday norm, overtime above the norm, bonuses and fines. Each month is paid on the 5th of the
 * next month; nothing dated after today is generated.
 */
const generateMockPayroll = (accountId: string, today: string): PayrollPeriod[] => {
    const random = createRandom(accountId);
    const randomInt = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
    const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
    const startRateCents = randomInt(15, 40) * 100;
    const periods: PayrollPeriod[] = [];

    for (let offset = SALARY_MOCK_HISTORY_MONTHS - 1; offset >= 0; offset -= 1) {
        const monthStart = new Date(Date.UTC(todayYear, todayMonth - 1 - offset, 1));
        const year = monthStart.getUTCFullYear();
        const monthIndex = monthStart.getUTCMonth();
        const isOngoing = offset === 0;
        const lastDay = daysInMonth(year, monthIndex);
        const lastCountedDay = isOngoing ? todayDay : lastDay;
        const hourlyRateCents =
            startRateCents + Math.floor((SALARY_MOCK_HISTORY_MONTHS - 1 - offset) / 12) * 200;
        const normHours =
            countWorkdays(year, monthIndex, lastCountedDay) * SALARY_MOCK_WORKDAY_HOURS;
        const hoursWorked = Math.max(0, normHours + randomInt(-8, 12));
        const overtimeHours = Math.max(0, hoursWorked - normHours);
        const overtimeRateCents = Math.round(hourlyRateCents * SALARY_MOCK_OVERTIME_MULTIPLIER);
        const adjustments = (count: number, min: number, max: number) =>
            Array.from({ length: count }, () => ({
                date: toIsoDate(year, monthIndex, randomInt(1, lastDay)),
                amountCents: randomInt(min, max) * 1_000,
            }))
                .filter(({ date }) => date <= today)
                .sort((a, b) => a.date.localeCompare(b.date));
        const payDateValue = new Date(Date.UTC(year, monthIndex + 1, SALARY_MOCK_PAY_DAY));

        periods.push({
            periodStart: toIsoDate(year, monthIndex, 1),
            payDate: toIsoDate(
                payDateValue.getUTCFullYear(),
                payDateValue.getUTCMonth(),
                payDateValue.getUTCDate(),
            ),
            isOngoing,
            hourlyRateCents,
            normHours,
            hoursWorked,
            overtimeHours,
            baseCents: (hoursWorked - overtimeHours) * hourlyRateCents,
            overtimeRateCents,
            overtimeCents: overtimeHours * overtimeRateCents,
            bonuses: adjustments(randomInt(0, 2), 5, 60),
            fines: adjustments(randomInt(0, 2), 1, 15),
            currency: SALARY_MOCK_CURRENCY,
        });
    }

    return periods;
};

// The changes list shows each salary when it is paid and each bonus/fine on the day it happened.
const toTransactions = (periods: PayrollPeriod[], today: string): SalaryTransaction[] =>
    periods.flatMap((period) => {
        const transactions: SalaryTransaction[] = [];
        if (period.payDate <= today) {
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

const toPayout = (period: PayrollPeriod, today: string) => {
    const { currency } = period;
    const bonusesCents = sumCents(period.bonuses);
    const finesCents = sumCents(period.fines);
    const totalCents = period.baseCents + period.overtimeCents + bonusesCents - finesCents;
    const isPaid = period.payDate <= today;
    const daysUntilPay = Math.round(
        (toUtcDate(period.payDate).getTime() - toUtcDate(today).getTime()) / DAY_MS,
    );
    const adjustment = (sign: 1 | -1) => (item: PayrollAdjustment) => ({
        dateLabel: formatDate(item.date),
        amount: formatAmount(sign * item.amountCents, currency),
    });

    return {
        id: period.periodStart,
        payDate: period.payDate,
        payDateLabel: formatDate(period.payDate),
        periodLabel: formatMonth(period.periodStart),
        amount: formatMoney(totalCents, currency),
        isNegative: totalCents < 0,
        status: isPaid ? SALARY_PAYOUT_STATUSES.PAID : SALARY_PAYOUT_STATUSES.UPCOMING,
        daysUntilPay: isPaid ? null : daysUntilPay,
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
    getChangesList(accountId: string, query: SalaryPageQuery, now: Date = new Date()) {
        const today = toToday(now);
        const range = resolveRange(query, today);
        const transactions = toTransactions(generateMockPayroll(accountId, today), today)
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
                amount: formatAmount(totalCents, SALARY_MOCK_CURRENCY),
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

    getHistory(accountId: string, page: number, now: Date = new Date()) {
        const today = toToday(now);
        const payouts = generateMockPayroll(accountId, today)
            .reverse()
            .map((period) => toPayout(period, today));
        const { items, pagination } = paginate(payouts, page, {});

        return { payoutsCount: payouts.length, payouts: items, pagination };
    },

    getYearlyTable(accountId: string, requestedYear?: number, now: Date = new Date()) {
        const today = toToday(now);
        const periods = generateMockPayroll(accountId, today);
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
                const isPaid = period.payDate <= today;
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
                    status: isPaid ? SALARY_PAYOUT_STATUSES.PAID : SALARY_PAYOUT_STATUSES.UPCOMING,
                };
            }),
            totals: {
                hoursWorked: sum((period) => period.hoursWorked),
                normHours: sum((period) => period.normHours),
                overtimeHours: sum((period) => period.overtimeHours),
                base: formatMoney(
                    sum((period) => period.baseCents),
                    SALARY_MOCK_CURRENCY,
                ),
                overtime: formatMoney(
                    sum((period) => period.overtimeCents),
                    SALARY_MOCK_CURRENCY,
                ),
                bonuses: formatAmount(
                    sum((period) => sumCents(period.bonuses)),
                    SALARY_MOCK_CURRENCY,
                ),
                fines: formatAmount(-sum((period) => sumCents(period.fines)), SALARY_MOCK_CURRENCY),
                total: formatMoney(sum(totalOf), SALARY_MOCK_CURRENCY),
                paid: formatMoney(
                    sum((period) => (period.payDate <= today ? totalOf(period) : 0)),
                    SALARY_MOCK_CURRENCY,
                ),
                hasUnpaid: yearPeriods.some((period) => period.payDate > today),
            },
        };
    },
};
