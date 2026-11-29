import type { Currency } from "@prisma/client";

export const PAYROLL_ENTRY_MESSAGES = {
    NOT_FOUND: "Payroll entry not found",
    CURRENCY_MISMATCH: "Adjustment currency differs from the employee's payroll currency",
    PAYROLL_NOT_OPEN: "The payroll for this period is closed; reopen it to change its amounts",
};

// Used for employees without compensation; their hourly rate is 0.
export const PAYROLL_DEFAULT_CURRENCY: Currency = "UAH";
export const MS_PER_HOUR = 60 * 60 * 1000;
