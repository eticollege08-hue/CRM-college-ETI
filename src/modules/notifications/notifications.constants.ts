export const NOTIFICATION_MESSAGES = {
    MARKED_READ: "Notification marked as read.",
    ALL_MARKED_READ: "Notifications marked as read.",
};

export const NOTIFICATION_DELIVERY = {
    // A claimed delivery returns to the queue if its driver does not report back in time.
    LEASE_SECONDS: 300,
    MAX_ATTEMPTS: 5,
    RETRY_BASE_SECONDS: 60,
    RETRY_MAX_SECONDS: 3600,
    MAX_CLAIM_BATCH: 100,
    LAST_ERROR_MAX_LENGTH: 500,
    LEASE_EXPIRED_ERROR: "Delivery lease expired after the last attempt.",
    RECIPIENT_INACTIVE_ERROR: "Recipient account or company is no longer active.",
} as const;

export const NOTIFICATION_CHANNEL_PATTERN = /^[a-z][a-z0-9_-]{1,39}$/;
