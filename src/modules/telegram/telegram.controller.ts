import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { TELEGRAM_MESSAGES } from "./telegram.constants.js";
import { telegramService } from "./telegram.service.js";

import type { Request, Response } from "express";
import type { TelegramService } from "./telegram.service.js";

function owner(req: Request) {
    const { companyId, userId } = getAuthUser(req);
    return { companyId, userAccountId: userId };
}

export class TelegramController {
    constructor(private readonly service: TelegramService = telegramService) {
        this.status = this.status.bind(this);
        this.createLink = this.createLink.bind(this);
        this.disconnect = this.disconnect.bind(this);
    }

    async status(req: Request, res: Response) {
        res.json({ success: true, telegram: await this.service.status(owner(req)) });
    }

    async createLink(req: Request, res: Response) {
        const link = await this.service.createLink(owner(req));
        res.status(HttpStatus.CREATED).json({
            success: true,
            message: TELEGRAM_MESSAGES.LINK_CREATED,
            link,
        });
    }

    async disconnect(req: Request, res: Response) {
        await this.service.disconnect(owner(req));
        res.json({ success: true, message: TELEGRAM_MESSAGES.DISCONNECTED });
    }
}

export const telegramController = new TelegramController();
