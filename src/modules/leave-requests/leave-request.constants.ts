export const LEAVE_REQUEST_MESSAGES = {
    NOT_FOUND: "Leave request not found",
    TYPE_NOT_FOUND: "Time type not found",
    NOT_LEAVE_TYPE: "Leave can be requested only for a LEAVE time type",
    TYPE_INACTIVE: "The leave type is inactive",
    INVALID_RANGE: "endDate must not be earlier than startDate",
    TOO_LONG: "A leave request can span at most 366 days",
    NO_WORKING_DAYS: "The period has no working days (Mon–Fri)",
    OVERLAP: "The period overlaps another leave request",
    WORK_TIME_CONFLICT: "Work time is logged on a day of the period",
    INSUFFICIENT_BALANCE: "Not enough leave balance for this request",
    yearlyLimitExceeded: (year: number, limit: number, left: number) =>
        `The yearly limit of ${limit} days for this leave type in ${year} is exceeded: ${left} left`,
    NOT_PENDING: "Only a pending leave request can be reviewed",
    SELF_REVIEW: "You cannot review your own leave request",
    NOT_CANCELLABLE:
        "Only a pending request or an approved one that has not started can be cancelled",
    CREATED: "Leave request created",
    APPROVED: "Leave request approved",
    REJECTED: "Leave request rejected",
    CANCELLED: "Leave request cancelled",
    TRANSACTION_CONFLICT: "Leave request was changed concurrently, try again",
};

export const LEAVE_REQUEST_TRANSACTION_MAX_ATTEMPTS = 3;
export const LEAVE_REQUEST_MAX_SPAN_DAYS = 366;
export const LEAVE_REQUEST_OVERLAP_CONSTRAINT = "employee_leave_request_no_overlap";
