export const TIME_TYPE_MESSAGES = {
    NOT_FOUND: "Time type not found",
    NAME_TAKEN: "Time type with this name already exists",
    UPDATED: "Time type updated",
    NO_CHANGES: "At least one of name, isActive or defaultMultiplier is required",
    NOT_WORK_TYPE: "Only work time types have a default multiplier",
    NOT_LEAVE_TYPE: "Only leave time types have a leave policy",
    LEAVE_POLICY_UPDATED: "Leave policy updated",
    LEAVE_POLICY_NO_CHANGES: "At least one leave policy field is required",
    ACCRUAL_INCOMPLETE:
        "A recurring accrual needs accrualAmount above 0, accrualInterval and accrualUnit together",
    BALANCE_REQUIRED:
        "initialGrant, accrualAmount and allowNegativeBalance need a leave type with a balance",
    PAY_MULTIPLIER_MISMATCH: "payMultiplier must be above 0 for paid leave and 0 for unpaid leave",
};

// Matches Decimal(6, 2) for day amounts and a ten-year ceiling for the accrual interval.
export const LEAVE_DAYS_MAX = 9999.99;
export const LEAVE_ACCRUAL_INTERVAL_MAX = 3650;

// Matches Decimal(5, 2) in the database.
export const TIME_TYPE_MULTIPLIER_MAX = 999.99;
