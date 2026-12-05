export const LEAVE_BALANCE_MESSAGES = {
    NOT_FOUND: "Employee not found",
    TRANSACTION_CONFLICT: "Leave balance was changed concurrently, try again",
};

export const LEAVE_BALANCE_TRANSACTION_MAX_ATTEMPTS = 3;

export const LEAVE_TRANSACTION_DESCRIPTIONS = {
    INITIAL_GRANT: "Initial grant",
    accrual: (periodEnd: string) => `Accrual for the period ending ${periodEnd}`,
    usage: (day: string) => `Leave on ${day}`,
};

// Idempotency keys: a grant is applied once per balance, an accrual once per period of an anchor,
// a leave day once per request.
export const leaveTransactionKey = {
    grant: (employeeId: string, timeTypeId: string) => `grant:${employeeId}:${timeTypeId}`,
    accrual: (employeeId: string, timeTypeId: string, anchor: string, period: number) =>
        `accrual:${employeeId}:${timeTypeId}:${anchor}:${period}`,
    usage: (leaveRequestId: string, day: string) => `usage:${leaveRequestId}:${day}`,
};
