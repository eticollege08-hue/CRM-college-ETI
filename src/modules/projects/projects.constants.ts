import type { ProjectBillingType, ProjectStatus } from "@prisma/client";

export const PROJECT_MESSAGES = {
    CREATED: "Project created",
    UPDATED: "Project updated",
    DELETED: "Project deleted",
    NOT_FOUND: "Project not found",
    CONFIRM_NAME_REQUIRED: "confirmName is required and must be a non-empty string",
    CONFIRM_NAME_MISMATCH: "The entered name does not match the project name.",
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
    PLANNED: "Planned",
    ACTIVE: "Active",
    ON_HOLD: "On hold",
    COMPLETED: "Completed",
    ARCHIVED: "Archived",
};

export const PROJECT_BILLING_LABELS: Record<ProjectBillingType, string> = {
    HOURLY: "Hourly",
    MONTHLY: "Monthly retainer",
    FIXED: "Fixed price",
    NON_BILLABLE: "Non-billable",
};

// What the budget means for each billing type.
export const PROJECT_BUDGET_LABELS: Record<ProjectBillingType, string> = {
    HOURLY: "Budget",
    MONTHLY: "Monthly fee",
    FIXED: "Fixed price",
    NON_BILLABLE: "Internal budget",
};

// Deadline reminders: a week before, the day before and on the day.
export const PROJECT_DEADLINE_REMINDER_DAYS = [7, 1, 0] as const;
