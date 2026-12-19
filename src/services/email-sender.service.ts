import nodemailer from "nodemailer";

import { getEmailConfig } from "#config/email.config.js";

const TIMEOUT_MS = 10_000;

// Carries only the SMTP status code: server responses may quote addresses or credentials.
export class EmailSendError extends Error {
    constructor(readonly code: number | null) {
        super(code === null ? "SMTP request failed." : `SMTP server responded with ${code}.`);
    }

    // Only a rejected recipient or message is final; auth and connection problems get fixed.
    get retryable() {
        return this.code === null || ![550, 551, 553, 554].includes(this.code);
    }
}

export class EmailSenderService {
    constructor(
        private readonly createTransport: typeof nodemailer.createTransport = nodemailer.createTransport,
    ) {}

    async send(message: { to: string; subject: string; text: string }) {
        const config = getEmailConfig();
        if (!config.enabled) throw new EmailSendError(null);

        const transport = this.createTransport({
            host: config.host,
            port: config.port,
            secure: config.port === 465,
            auth: { user: config.user, pass: config.password },
            connectionTimeout: TIMEOUT_MS,
            greetingTimeout: TIMEOUT_MS,
            socketTimeout: TIMEOUT_MS,
        });
        try {
            await transport.sendMail({ from: config.from, ...message });
        } catch (error) {
            const code =
                typeof error === "object" &&
                error !== null &&
                "responseCode" in error &&
                typeof error.responseCode === "number"
                    ? error.responseCode
                    : null;
            throw new EmailSendError(code);
        } finally {
            transport.close();
        }
    }
}

export const emailSenderService = new EmailSenderService();
