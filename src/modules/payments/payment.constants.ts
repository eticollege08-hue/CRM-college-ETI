export const PAYMENT_MESSAGES = {
    NOT_FOUND: "Payment not found",
    PAYROLL_ENTRY_NOT_FOUND: "Payroll entry not found",
    EXCEEDS_TOTAL: "Payments would exceed the payroll entry total",
    PAYROLL_NOT_CLOSED: "Payments can be created only for a closed payroll",
    NOT_SUBMITTABLE: "Only draft payments can be submitted",
    NOT_REVIEWABLE: "Only pending payments can be approved or rejected",
    NOT_PAYABLE: "Only approved payments can be marked as paid",
    NOT_CANCELLABLE: "Only approved payments can be cancelled",
    TRANSACTION_CONFLICT: "Payment was changed concurrently, try again",
    CREATED: "Payment created",
    UPDATED: "Payment updated",
    DELETED: "Payment deleted",
    NOT_EDITABLE: "Only draft payments can be edited or deleted",
    SUBMITTED: "Payment submitted for approval",
    APPROVED: "Payment approved",
    REJECTED: "Payment rejected",
    PAID: "Payment marked as paid",
    CANCELLED: "Payment cancelled",
};

export const PAYMENT_TRANSACTION_MAX_ATTEMPTS = 3;

// Matches Decimal(12, 2) in the database.
export const PAYMENT_AMOUNT_MAX = 9999999999.99;
