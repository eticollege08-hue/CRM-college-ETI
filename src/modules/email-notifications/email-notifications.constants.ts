export const EMAIL_CHANNEL = "email";

export const EMAIL_WORKER = {
    BATCH_SIZE: 20,
    IDLE_MS: 5000,
    ERROR_BACKOFF_MS: 10_000,
};

export const EMAIL_MESSAGES = {
    DISABLED: "Email notifications are not configured.",
    UPDATED: "Email notification settings updated.",
    GENERIC_SUBJECT: "Нове сповіщення в Nexora CRM",
    GENERIC_BODY: "У вас нове сповіщення в Nexora CRM.",
};

export const EMAIL_DELIVERY_ERRORS = {
    NOT_SUBSCRIBED: "Recipient has not enabled email notifications.",
};
