import type { Role } from "@prisma/client";

export const TIME_ENTRY_MESSAGES = {
    NOT_FOUND: "Time entry not found",
    EMPLOYEE_NOT_FOUND: "Employee not found",
    INVALID_INTERVAL: "Start time must be earlier than end time",
    TOO_SHORT: "Time entry must last at least 10 minutes",
    INVALID_RANGE: "Range start must not be later than range end",
    OVERLAP: "Time entry overlaps another entry of this employee",
    NOT_EDITABLE: "Only draft or rejected time entries can be edited",
    NOT_DELETABLE: "Only draft time entries can be deleted",
    NOT_SUBMITTABLE: "Only draft time entries can be submitted",
    NOT_REVIEWABLE: "Only pending time entries can be approved or rejected",
    SELF_REVIEW: "You cannot approve or reject your own time entry",
    TRANSACTION_CONFLICT: "Time entry was changed concurrently, try again",
    CREATED: "Time entry created",
    UPDATED: "Time entry updated",
    DELETED: "Time entry deleted",
    SUBMITTED: "Time entry submitted for approval",
    APPROVED: "Time entry approved",
    REJECTED: "Time entry rejected",
};

export const TIME_ENTRY_MIN_DURATION_MS = 10 * 60 * 1000;
export const TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS = 3;
export const TIME_ENTRY_OVERLAP_CONSTRAINT = "employee_time_entry_no_overlap";

// May act on entries of any employee in the company.
export const TIME_ENTRY_COMPANY_WIDE_ROLES: readonly Role[] = ["OWNER", "HR"];
export const TIME_ENTRY_REVIEWER_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
