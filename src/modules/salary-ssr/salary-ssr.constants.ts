export const PAGE_PATH = { SALARY: "pages/salary" };

export const PAGE_DATA = {
    SALARY: { css: "salary", js: "salary", activePage: "salary", hideBrand: true },
};

export const SALARY_PAGE_SIZE = 15;

export const SALARY_TRANSACTION_TYPES = {
    SALARY: { key: "salary", label: "Salary", isWithdrawal: false },
    BONUS: { key: "bonus", label: "Bonus", isWithdrawal: false },
    FINE: { key: "fine", label: "Fine", isWithdrawal: true },
} as const;

export const SALARY_VIEWS = {
    CHANGES: "changes",
    HISTORY: "history",
    YEARLY: "yearly",
} as const;

export const SALARY_VIEW_OPTIONS = [
    { key: SALARY_VIEWS.CHANGES, label: "Salary changes list" },
    { key: SALARY_VIEWS.HISTORY, label: "Salary history" },
    { key: SALARY_VIEWS.YEARLY, label: "Yearly table" },
];

// The chosen view is a display preference only, so a browser cookie is enough (no account setting).
export const SALARY_VIEW_COOKIE = {
    NAME: "salary_view",
    PATH: "/salary",
    MAX_AGE_MS: 365 * 24 * 60 * 60 * 1000,
};

export const SALARY_PAYOUT_STATUSES = {
    PAID: { key: "paid", label: "Paid" },
    UPCOMING: { key: "upcoming", label: "Upcoming" },
} as const;

// Mock payroll rules until the payroll API exists.
export const SALARY_MOCK_HISTORY_MONTHS = 24;
export const SALARY_MOCK_CURRENCY = "USD";
export const SALARY_MOCK_PAY_DAY = 5;
export const SALARY_MOCK_WORKDAY_HOURS = 8;
export const SALARY_MOCK_OVERTIME_MULTIPLIER = 1.5;
