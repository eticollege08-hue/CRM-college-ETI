import type { Currency } from "@prisma/client";

export const PAYROLL_ENTRY_MESSAGES = {
    NOT_FOUND: "Payroll entry not found",
    CURRENCY_MISMATCH: "Adjustment currency differs from the employee's payroll currency",
    PAYROLL_NOT_OPEN: "The payroll for this period is closed; reopen it to change its amounts",
};

// Used for months without a salary version; their hourly rate is 0.
export const PAYROLL_DEFAULT_CURRENCY: Currency = "UAH";
export const MINUTES_PER_HOUR = 60;
// A paid leave day is paid as a full working day.
export const PAID_LEAVE_DAY_MINUTES = 8 * MINUTES_PER_HOUR;
// Rates keep 6 decimal places; row amounts are rounded half up to kopecks.
export const HOURLY_RATE_DECIMALS = 6;
export const AMOUNT_DECIMALS = 2;
