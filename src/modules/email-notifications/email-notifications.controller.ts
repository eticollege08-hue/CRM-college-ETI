import { getAuthUser } from "#utils/auth-user.util.js";

import { EMAIL_MESSAGES } from "./email-notifications.constants.js";
import { emailNotificationsService } from "./email-notifications.service.js";

import type { Request, Response } from "express";
import type { EmailNotificationsService } from "./email-notifications.service.js";

function owner(req: Request) {
    const { companyId, userId } = getAuthUser(req);
    return { companyId, userAccountId: userId };
}

export class EmailNotificationsController {
    constructor(private readonly service: EmailNotificationsService = emailNotificationsService) {
        this.status = this.status.bind(this);
        this.update = this.update.bind(this);
    }

    async status(req: Request, res: Response) {
        res.json({ success: true, emailNotifications: await this.service.status(owner(req)) });
    }

    async update(req: Request, res: Response) {
        res.json({
            success: true,
            message: EMAIL_MESSAGES.UPDATED,
            emailNotifications: await this.service.setSubscribed(owner(req), req.body.subscribed),
        });
    }
}

export const emailNotificationsController = new EmailNotificationsController();
