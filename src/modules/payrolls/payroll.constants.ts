export const PAYROLL_MESSAGES = {
    NOT_FOUND: "Payroll not found",
    TRANSACTION_CONFLICT: "Payroll was changed concurrently, try again",
    MONTH_CLOSED: "The payroll for this month is closed; its time and amounts cannot be changed",
    FUTURE_MONTH: "A payroll cannot be opened before its month starts",
    NOT_CLOSABLE: "Only open payrolls can be closed",
    MONTH_NOT_ENDED: "A payroll can be closed only after its month has ended",
    HAS_UNREVIEWED_DAYS:
        "Approve the pending work days of this month and resolve the rejected ones before closing it",
    HAS_PENDING_PAID_LEAVE:
        "Approve or reject the pending paid leave requests of this month before closing it",
    NOT_REOPENABLE:
        "Only closed payrolls without payments (other than rejected or cancelled ones) can be reopened",
    CLOSED: "Payroll closed",
    REOPENED: "Payroll reopened",
};

export const PAYROLL_TRANSACTION_MAX_ATTEMPTS = 3;
