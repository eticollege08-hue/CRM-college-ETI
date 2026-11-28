export const PAYROLL_MESSAGES = {
    NOT_FOUND: "Payroll not found",
    INVALID_PERIOD: "Period start must be earlier than period end",
    OVERLAP: "Payroll period overlaps another payroll of the company",
    HAS_ENTRIES: "Payroll with recorded hours, adjustments or payments cannot be deleted",
    TRANSACTION_CONFLICT: "Payroll was changed concurrently, try again",
    CREATED: "Payroll created",
    UPDATED: "Payroll updated",
    DELETED: "Payroll deleted",
};

export const PAYROLL_TRANSACTION_MAX_ATTEMPTS = 3;
// Name of the PostgreSQL exclusion constraint added in the migration.
export const PAYROLL_OVERLAP_CONSTRAINT = "employee_payroll_no_overlap";
