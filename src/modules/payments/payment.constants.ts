import type { Role } from "@prisma/client";

export const PAYMENT_MESSAGES = {
    NOT_FOUND: "Payment not found",
    PAYROLL_ENTRY_NOT_FOUND: "Payroll entry not found",
    EXCEEDS_TOTAL: "Payments would exceed the payroll entry total",
    NOT_SUBMITTABLE: "Only draft payments can be submitted",
    NOT_REVIEWABLE: "Only pending payments can be approved or rejected",
    NOT_PAYABLE: "Only approved payments can be marked as paid",
    TRANSACTION_CONFLICT: "Payment was changed concurrently, try again",
    CREATED: "Payment created",
    SUBMITTED: "Payment submitted for approval",
    APPROVED: "Payment approved",
    REJECTED: "Payment rejected",
    PAID: "Payment marked as paid",
};

export const PAYMENT_TRANSACTION_MAX_ATTEMPTS = 3;

// Matches Decimal(12, 2) in the database.
export const PAYMENT_AMOUNT_MAX = 9999999999.99;

// Same roles that may view salaries; a MANAGER only sees direct subordinates.
export const PAYMENT_READER_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
