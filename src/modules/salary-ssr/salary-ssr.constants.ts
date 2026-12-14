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

// Mock history spans this many months back so a custom range can produce several pages.
export const SALARY_MOCK_HISTORY_MONTHS = 24;
export const SALARY_MOCK_CURRENCY = "USD";
