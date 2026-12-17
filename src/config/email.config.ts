export type EmailConfig =
    | { enabled: false }
    | {
          enabled: true;
          host: string;
          port: number;
          user: string;
          password: string;
          from: string;
          // Base of links back into the CRM; messages go without a link when it is not set.
          appBaseUrl: string | null;
      };

function readRequired(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`${name} is required when EMAIL_ENABLED=true.`);
    return value;
}

function readAppBaseUrl(): string | null {
    const value = process.env.APP_BASE_URL?.trim();
    if (!value) return null;
    const url = URL.parse(value);
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
        throw new Error("APP_BASE_URL must be an http(s) URL.");
    }
    return url.origin;
}

export function getEmailConfig(): EmailConfig {
    const enabled = process.env.EMAIL_ENABLED ?? "false";
    if (enabled !== "true" && enabled !== "false") {
        throw new Error("EMAIL_ENABLED must be true or false.");
    }
    if (enabled === "false") return { enabled: false };

    const portValue = process.env.SMTP_PORT?.trim() || "465";
    const port = Number(portValue);
    if (!/^\d+$/.test(portValue) || port < 1 || port > 65535) {
        throw new Error("SMTP_PORT must be an integer between 1 and 65535.");
    }
    const user = readRequired("SMTP_USER");

    return {
        enabled: true,
        host: readRequired("SMTP_HOST"),
        port,
        user,
        password: readRequired("SMTP_PASSWORD"),
        from: process.env.EMAIL_FROM?.trim() || user,
        appBaseUrl: readAppBaseUrl(),
    };
}
