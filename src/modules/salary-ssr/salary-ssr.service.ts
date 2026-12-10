import {
    SALARY_MOCK_CURRENCY,
    SALARY_MOCK_HISTORY_MONTHS,
    SALARY_PAGE_SIZE,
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

const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (year: number, monthIndex: number, day: number) =>
    `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
const daysInMonth = (year: number, monthIndex: number) =>
    new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

const formatDate = (isoDate: string) => {
    const [year, month, day] = isoDate.split("-").map(Number);
    return dateFormatter.format(new Date(Date.UTC(year, month - 1, day)));
};

const formatAmount = (cents: number, currency: string) => {
    const sign = cents < 0 ? "−" : "+";
    return `${sign}${amountFormatter.format(Math.abs(cents) / 100)} ${currency}`;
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
 * Mock data until the payroll API exists: the salary for the previous month is paid on the 5th,
 * plus a few bonuses and fines on random days. Entries after today are not generated.
 */
const generateMockTransactions = (accountId: string, today: string): SalaryTransaction[] => {
    const random = createRandom(accountId);
    const randomInt = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
    const [todayYear, todayMonth] = today.split("-").map(Number);
    const baseSalaryCents = randomInt(15, 40) * 10_000;
    const transactions: SalaryTransaction[] = [];

    for (let offset = SALARY_MOCK_HISTORY_MONTHS - 1; offset >= 0; offset -= 1) {
        const monthStart = new Date(Date.UTC(todayYear, todayMonth - 1 - offset, 1));
        const year = monthStart.getUTCFullYear();
        const monthIndex = monthStart.getUTCMonth();
        const lastDay = daysInMonth(year, monthIndex);
        const push = (day: number, type: SalaryTransactionType, amountCents: number) => {
            const date = toIsoDate(year, monthIndex, day);
            const hoursWorked =
                type === SALARY_TRANSACTION_TYPES.SALARY ? randomInt(140, 176) : null;
            if (date > today) return;
            transactions.push({
                id: `${date}-${type.key}-${transactions.length}`,
                date,
                type,
                amountCents,
                currency: SALARY_MOCK_CURRENCY,
                hoursWorked,
            });
        };

        push(5, SALARY_TRANSACTION_TYPES.SALARY, baseSalaryCents + randomInt(-20, 20) * 1_000);
        for (let index = randomInt(0, 2); index > 0; index -= 1) {
            push(randomInt(1, lastDay), SALARY_TRANSACTION_TYPES.BONUS, randomInt(5, 60) * 1_000);
        }
        for (let index = randomInt(0, 2); index > 0; index -= 1) {
            push(randomInt(1, lastDay), SALARY_TRANSACTION_TYPES.FINE, randomInt(1, 15) * 1_000);
        }
    }

    return transactions;
};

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

const buildPagination = (
    currentPage: number,
    pagesQuantity: number,
    range: { from: string; to: string },
) => {
    const queryFor = (page: number) =>
        `?${new URLSearchParams({ from: range.from, to: range.to, page: String(page) }).toString()}`;
    const visible = new Set([1, pagesQuantity, currentPage - 1, currentPage, currentPage + 1]);
    const pages: { number: number | null; query: string | null; isCurrent: boolean }[] = [];

    for (let page = 1; page <= pagesQuantity; page += 1) {
        if (visible.has(page)) {
            pages.push({ number: page, query: queryFor(page), isCurrent: page === currentPage });
        } else if (pages.at(-1)?.number !== null) {
            pages.push({ number: null, query: null, isCurrent: false });
        }
    }

    return {
        currentPage,
        pagesQuantity,
        pages,
        prevQuery: currentPage > 1 ? queryFor(currentPage - 1) : null,
        nextQuery: currentPage < pagesQuantity ? queryFor(currentPage + 1) : null,
    };
};

export const salaryPageService = {
    getPageData(accountId: string, query: SalaryPageQuery, now: Date = new Date()) {
        // Server-local calendar day decides what "today" and "current month" are.
        const today = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
        const range = resolveRange(query, today);
        const transactions = generateMockTransactions(accountId, today)
            .filter((transaction) => transaction.date >= range.from && transaction.date <= range.to)
            .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

        const totalCents = transactions.reduce(
            (sum, { type, amountCents }) => sum + (type.isWithdrawal ? -amountCents : amountCents),
            0,
        );
        const pagesQuantity = Math.max(1, Math.ceil(transactions.length / SALARY_PAGE_SIZE));
        const currentPage = Math.min(query.page, pagesQuantity);
        const offset = (currentPage - 1) * SALARY_PAGE_SIZE;

        return {
            range,
            total: {
                amount: formatAmount(totalCents, SALARY_MOCK_CURRENCY),
                isNegative: totalCents < 0,
            },
            transactionsCount: transactions.length,
            transactions: transactions
                .slice(offset, offset + SALARY_PAGE_SIZE)
                .map((transaction) => ({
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
            pagination: buildPagination(currentPage, pagesQuantity, range),
        };
    },
};
