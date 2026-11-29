export const PAYROLL_MESSAGES = {
    NOT_FOUND: "Payroll not found",
    INVALID_PERIOD: "Period start must be earlier than period end",
    OVERLAP: "Payroll period overlaps another payroll of the company",
    HAS_ENTRIES: "Payroll with recorded hours, adjustments or payments cannot be deleted",
    TRANSACTION_CONFLICT: "Payroll was changed concurrently, try again",
    CREATED: "Payroll created",
    UPDATED: "Payroll updated",
    DELETED: "Payroll deleted",
    NOT_OPEN: "Only open payrolls can be changed",
    WOULD_UNLINK:
        "The new period would leave approved hours or adjustments of this payroll outside it",
    NOT_CLOSABLE: "Only open payrolls can be closed",
    NOT_REOPENABLE:
        "Only closed payrolls without payments (other than rejected ones) can be reopened",
    HAS_PENDING_TIME: "Approve or reject the pending time entries of this period before closing it",
    NOT_PAYABLE: "Only closed payrolls can be marked as paid",
    NOT_FULLY_PAID: "Every payroll entry must be fully paid before the payroll is marked as paid",
    CLOSED: "Payroll closed",
    REOPENED: "Payroll reopened",
    PAID: "Payroll marked as paid",
};

export const PAYROLL_TRANSACTION_MAX_ATTEMPTS = 3;
// Name of the PostgreSQL exclusion constraint added in the migration.
export const PAYROLL_OVERLAP_CONSTRAINT = "employee_payroll_no_overlap";
