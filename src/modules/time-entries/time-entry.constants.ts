import type { Role } from "@prisma/client";

export const TIME_ENTRY_MESSAGES = {
    NOT_FOUND: "Time entry not found",
    EMPLOYEE_NOT_FOUND: "Employee not found",
    PROJECT_NOT_FOUND: "Project not found",
    TYPE_REQUIRED_FOR_PROJECT:
        "A new time type of the project is required when the project changes",
    EMPTY_UPDATE: "At least one of workDate, minutes, typeId or projectId is required",
    PAYROLL_CLOSED: "The payroll for this period is closed; time entries in it cannot be changed",
    INVALID_RANGE: "Range start must not be later than range end",
    DUPLICATE: "This employee already has a time entry for this day, project and type",
    DAY_LIMIT: "Time entries of one day cannot exceed 24 hours",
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

export const TIME_ENTRY_MINUTES_PER_DAY = 24 * 60;
export const TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS = 3;
export const TIME_ENTRY_DAILY_UNIQUE_INDEX = "employee_time_entry_daily_unique";

// May act on entries of any employee in the company.
export const TIME_ENTRY_COMPANY_WIDE_ROLES: readonly Role[] = ["OWNER", "HR"];
export const TIME_ENTRY_REVIEWER_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
