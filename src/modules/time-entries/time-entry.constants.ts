import type { Role } from "@prisma/client";

export const TIME_ENTRY_MESSAGES = {
    NOT_FOUND: "Time entry not found",
    EMPLOYEE_NOT_FOUND: "Employee not found",
    PROJECT_NOT_FOUND: "Project not found",
    TYPE_REQUIRED_FOR_PROJECT:
        "A new time type of the project is required when the project changes",
    INVALID_INTERVAL: "Start time must be earlier than end time",
    TOO_SHORT: "Time entry must last at least 30 minutes",
    NOT_IN_STEPS: "Time entry duration must be a multiple of 30 minutes",
    PAYROLL_CLOSED: "The payroll for this period is closed; time entries in it cannot be changed",
    INVALID_RANGE: "Range start must not be later than range end",
    OVERLAP: "Time entry overlaps another entry of this employee",
    ON_LEAVE: "The employee has a leave request on this day",
    NOT_EDITABLE: "Only draft or rejected time entries can be edited",
    NO_PAYROLL: "No payroll covers this time entry; create the payroll for its period first",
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

// Whole half-hours keep hours exact in Decimal(10, 2) payroll lines.
export const TIME_ENTRY_STEP_MS = 30 * 60 * 1000;
export const TIME_ENTRY_MIN_DURATION_MS = TIME_ENTRY_STEP_MS;
export const TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS = 3;
export const TIME_ENTRY_OVERLAP_CONSTRAINT = "employee_time_entry_no_overlap";

// May act on entries of any employee in the company.
export const TIME_ENTRY_COMPANY_WIDE_ROLES: readonly Role[] = ["OWNER", "HR"];
export const TIME_ENTRY_REVIEWER_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
