import type { Role } from "@prisma/client";

export const WORK_DAY_MESSAGES = {
    NOT_FOUND: "Work day not found",
    ENTRY_NOT_FOUND: "Time entry not found",
    PROJECT_NOT_FOUND: "Project not found",
    TYPE_REQUIRED_FOR_PROJECT:
        "A new time type of the project is required when the project changes",
    EMPTY_UPDATE: "At least one of time, comment, typeId or projectId is required",
    INVALID_TIME: 'Time must look like "02h 30m", "2h" or "45m"',
    TIME_RANGE: "Time must be from 1 minute to 24 hours",
    INVALID_RANGE: "Range start must not be later than range end",
    DUPLICATE: "This day already has time for this project and type",
    DAY_LIMIT: "Time of one day cannot exceed 24 hours",
    ON_LEAVE: "The employee has a leave request on this day",
    NOT_EDITABLE: "Only draft or rejected work days can be changed",
    NOT_DELETABLE: "Only draft or rejected work days can be deleted",
    NOT_SUBMITTABLE: "Only draft work days with logged time can be submitted",
    FUTURE_SUBMIT: "A work day cannot be submitted before it starts",
    NOT_REVIEWABLE: "Only pending work days can be approved or rejected",
    SELF_REVIEW: "You cannot approve or reject your own work day",
    TRANSACTION_CONFLICT: "Work day was changed concurrently, try again",
    LOGGED: "Time logged",
    UPDATED: "Time entry updated",
    ENTRY_DELETED: "Time entry deleted",
    DELETED: "Work day deleted",
    SUBMITTED: "Work day submitted for approval",
    APPROVED: "Work day approved",
    REJECTED: "Work day rejected",
};

export const WORK_DAY_MINUTES_PER_DAY = 24 * 60;
export const WORK_DAY_COMMENT_MAX_LENGTH = 1000;
export const WORK_DAY_TRANSACTION_MAX_ATTEMPTS = 3;

// May review and delete rejected days of any employee in the company.
export const WORK_DAY_COMPANY_WIDE_ROLES: readonly Role[] = ["OWNER", "HR"];
export const WORK_DAY_REVIEWER_ROLES: Role[] = ["OWNER", "HR", "MANAGER"];
