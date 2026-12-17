import "dotenv/config";
import cookieParser from "cookie-parser";
import express from "express";
import path from "node:path";
import nunjucks from "nunjucks";

import { getAuthAllowedOrigins, getAuthCookieSecure, getBcryptCost } from "#config/auth.config.js";
import { getGoogleCalendarConfig } from "#config/google-calendar.config.js";
import { getJwtConfig } from "#config/jwt.config.js";
import { getEmailConfig } from "#config/email.config.js";
import { emailNotificationsService } from "#modules/email-notifications/email-notifications.service.js";
import { startEmailWorker } from "#modules/email-notifications/email-notifications.worker.js";
import { getTelegramConfig } from "#config/telegram.config.js";
import { telegramService } from "#modules/telegram/telegram.service.js";
import { startTelegramWorker } from "#modules/telegram/telegram.worker.js";
import { errorHandler } from "#middlewares/error.middleware.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import apiRoutes from "#routes/api/index.js";
import ssrRoutes from "#routes/ssr/index.js";
import { API_MESSAGES } from "#constants/api-messages.constants.js";
import { ApiError } from "#utils/error.util.js";

import { seedMockAccounts } from "./scripts/auth-seed.script.js";

getJwtConfig();
getAuthAllowedOrigins();
getAuthCookieSecure();
getBcryptCost();
getGoogleCalendarConfig();
getTelegramConfig();
telegramService.registerChannel();
getEmailConfig();
emailNotificationsService.registerChannel();

const app = express();
app.set("trust proxy", false);
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(process.cwd(), "src", "public")));

nunjucks.configure(path.join(process.cwd(), "src", "views"), {
    autoescape: true,
    express: app,
    watch: process.env.NODE_ENV !== "production",
});
app.set("view engine", "njk");
app.use("/", ssrRoutes);
app.use("/api", apiRoutes);
app.use((_req, _res, next) => next(new ApiError(HttpStatus.NOT_FOUND, API_MESSAGES.NOT_FOUND)));
app.use(errorHandler);

const port = process.env.PORT || 3000;

async function start() {
    // The seed refuses to run outside development, so it is only attempted there.
    if (process.env.NODE_ENV === "development") await seedMockAccounts();
    app.listen(port, () => {
        console.log("Server is started on port " + port);
        startTelegramWorker();
        startEmailWorker();
    });
}

start().catch(() => {
    console.error("Server failed to start. Check configuration and database availability.");
    process.exitCode = 1;
});
