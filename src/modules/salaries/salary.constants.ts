export const SALARY_MESSAGES = {
    NOT_FOUND: "Salary not found",
    CREATED: "Salary version created",
    REPLACED: "Salary version replaced",
    DATE_TAKEN: "A salary version from this date already exists; replace it instead",
    ALREADY_REPLACED: "This salary version has already been replaced",
    PERIOD_CLOSED: "The salary would change a closed payroll month",
    CURRENCY_NOT_FROM_FIRST: "The salary currency can change only from the 1st day of a month",
    TRANSACTION_CONFLICT: "Salary was changed concurrently, try again",
};

export const SALARY_TRANSACTION_MAX_ATTEMPTS = 3;

// Same bound as the Decimal(12, 2) column.
export const SALARY_MAX_AMOUNT = 9999999999.99;
