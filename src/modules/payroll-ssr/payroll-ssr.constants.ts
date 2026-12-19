import type { PaymentStatus, Role } from "@prisma/client";

export const PAGE_PATH = {
    PAYROLL: "pages/payroll",
    PAYROLL_MONTH: "pages/payroll-month",
    PAYMENTS: "pages/payments",
};

export const PAGE_DATA = {
    PAYROLL: { css: "payroll", js: "payroll", activePage: "payroll", hideBrand: true },
    PAYROLL_MONTH: { css: "payroll", js: "payroll", activePage: "payroll", hideBrand: true },
    PAYMENTS: { css: "payroll", js: "payroll", activePage: "payments", hideBrand: true },
};

// A MANAGER sees and pays only direct subordinates (the salary rule); other roles get 404.
export const PAYROLL_PAGE_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
// Closing and reopening a month concerns the whole company.
export const PAYROLL_MONTH_MANAGERS: Role[] = ["OWNER", "HR"];

export const PAYMENTS_PAGE_SIZE = 20;

// Queue tabs in workflow order; the queue opens on what waits for a decision.
export const PAYMENT_TAB_STATUSES: PaymentStatus[] = [
    "DRAFT",
    "PENDING",
    "APPROVED",
    "PAID",
    "REJECTED",
    "CANCELLED",
];
export const PAYMENT_DEFAULT_STATUS: PaymentStatus = "PENDING";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
    DRAFT: "Draft",
    PENDING: "Pending",
    APPROVED: "Approved",
    PAID: "Paid",
    REJECTED: "Rejected",
    CANCELLED: "Cancelled",
};

export const PAYROLL_STATUS_LABELS = {
    OPEN: "Open",
    CLOSED: "Closed",
    PAID: "Paid",
};
