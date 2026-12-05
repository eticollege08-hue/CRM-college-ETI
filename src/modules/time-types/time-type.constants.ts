export const TIME_TYPE_MESSAGES = {
    NOT_FOUND: "Time type not found",
    NAME_TAKEN: "Time type with this name already exists",
    UPDATED: "Time type updated",
    NO_CHANGES: "At least one of name, isActive or defaultMultiplier is required",
    NOT_WORK_TYPE: "Only work time types have a default multiplier",
};

// Matches Decimal(5, 2) in the database.
export const TIME_TYPE_MULTIPLIER_MAX = 999.99;
