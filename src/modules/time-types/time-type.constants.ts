export const TIME_TYPE_MESSAGES = {
    NOT_FOUND: "Time type not found",
    NAME_TAKEN: "Active time type with this name already exists",
    CREATED: "Time type created",
    RENAMED: "Time type renamed",
    MULTIPLIER_UPDATED: "Time type multiplier updated",
    DELETED: "Time type deleted",
    TRANSACTION_CONFLICT: "Time type was changed concurrently, try again",
};

export const TIME_TYPE_TRANSACTION_MAX_ATTEMPTS = 3;

// Matches Decimal(5, 2) in the database.
export const TIME_TYPE_MULTIPLIER_MAX = 999.99;
