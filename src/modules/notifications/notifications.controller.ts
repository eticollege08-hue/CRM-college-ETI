import { getAuthUser } from "#utils/auth-user.util.js";

import { NOTIFICATION_MESSAGES } from "./notifications.constants.js";
import { notificationPageSchema } from "./notifications.schema.js";
import { notificationsService } from "./notifications.service.js";

import type { Request, Response } from "express";
import type { NotificationsService } from "./notifications.service.js";

function recipient(req: Request) {
    const { companyId, userId } = getAuthUser(req);
    return { companyId, recipientAccountId: userId };
}

export class NotificationsController {
    constructor(private readonly service: NotificationsService = notificationsService) {
        this.list = this.list.bind(this);
        this.count = this.count.bind(this);
        this.read = this.read.bind(this);
        this.readAll = this.readAll.bind(this);
    }

    async list(req: Request, res: Response) {
        res.json({
            success: true,
            ...(await this.service.list(recipient(req), notificationPageSchema.parse(req.query))),
        });
    }

    async count(req: Request, res: Response) {
        res.json({ success: true, unreadCount: await this.service.unreadCount(recipient(req)) });
    }

    async read(req: Request, res: Response) {
        const notification = await this.service.markRead(recipient(req), String(req.params.id));
        res.json({ success: true, message: NOTIFICATION_MESSAGES.MARKED_READ, notification });
    }

    async readAll(req: Request, res: Response) {
        const { count } = await this.service.markAllRead(recipient(req));
        res.json({
            success: true,
            message: NOTIFICATION_MESSAGES.ALL_MARKED_READ,
            updatedCount: count,
        });
    }
}

export const notificationsController = new NotificationsController();
