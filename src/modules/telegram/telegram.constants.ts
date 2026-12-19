export const TELEGRAM_CHANNEL = "telegram";

export const TELEGRAM_LINK_TTL_MS = 15 * 60 * 1000;

export const TELEGRAM_WORKER = {
    BATCH_SIZE: 20,
    IDLE_MS: 5000,
    POLL_WAIT_SECONDS: 25,
    ERROR_BACKOFF_MS: 10_000,
};

export const TELEGRAM_MESSAGES = {
    DISABLED: "Telegram notifications are not configured.",
    LINK_CREATED: "Telegram link created.",
    DISCONNECTED: "Telegram disconnected.",
};

export const TELEGRAM_BOT_REPLIES = {
    CONNECTED: "✅ Telegram підключено. Сюди приходитимуть сповіщення з Nexora CRM.",
    INVALID_LINK:
        "Посилання недійсне або застаріло. Відкрийте профіль у CRM і натисніть «Connect Telegram» ще раз.",
    HOW_TO_CONNECT:
        "Щоб отримувати сповіщення, відкрийте профіль у CRM і натисніть «Connect Telegram».",
    GENERIC_NOTIFICATION: "У вас нове сповіщення в Nexora CRM.",
};

export const TELEGRAM_DELIVERY_ERRORS = {
    NOT_CONNECTED: "Recipient has not connected Telegram.",
    BOT_BLOCKED: "Recipient blocked the bot; the connection was removed.",
};
