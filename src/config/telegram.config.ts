export type TelegramConfig =
    | { enabled: false }
    | {
          enabled: true;
          botToken: string;
          botUsername: string;
          // Base of links back into the CRM; messages go without a link when it is not set.
          appBaseUrl: string | null;
      };

function readRequired(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`${name} is required when TELEGRAM_ENABLED=true.`);
    return value;
}

function readAppBaseUrl(): string | null {
    const value = process.env.APP_BASE_URL?.trim();
    if (!value) return null;
    const url = URL.parse(value);
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.origin === "null") {
        throw new Error("APP_BASE_URL must be an http(s) URL.");
    }
    return url.origin;
}

export function getTelegramConfig(): TelegramConfig {
    const enabled = process.env.TELEGRAM_ENABLED ?? "false";
    if (enabled !== "true" && enabled !== "false") {
        throw new Error("TELEGRAM_ENABLED must be true or false.");
    }
    if (enabled === "false") return { enabled: false };

    const botToken = readRequired("TELEGRAM_BOT_TOKEN");
    if (!/^\d+:[\w-]+$/.test(botToken)) {
        throw new Error("TELEGRAM_BOT_TOKEN has an invalid format.");
    }
    const botUsername = readRequired("TELEGRAM_BOT_USERNAME").replace(/^@/, "");
    if (!/^\w{5,32}$/.test(botUsername)) {
        throw new Error("TELEGRAM_BOT_USERNAME has an invalid format.");
    }

    return { enabled: true, botToken, botUsername, appBaseUrl: readAppBaseUrl() };
}
