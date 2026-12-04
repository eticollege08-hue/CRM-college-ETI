import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { FILE_MESSAGES } from "./files.constants.js";
import { filesService } from "./files.service.js";

import type { FilesService } from "./files.service.js";
import type { Request, Response } from "express";

export class FilesController {
    constructor(private readonly service: FilesService = filesService) {
        this.upload = this.upload.bind(this);
        this.list = this.list.bind(this);
        this.get = this.get.bind(this);
        this.download = this.download.bind(this);
        this.remove = this.remove.bind(this);
    }

    async upload(req: Request, res: Response) {
        const actor = getAuthUser(req);
        const file = await this.service.upload(
            { userId: actor.userId, companyId: actor.companyId },
            req.file,
        );
        res.status(HttpStatus.CREATED).json({
            success: true,
            message: FILE_MESSAGES.UPLOADED,
            file,
        });
    }

    async list(req: Request, res: Response) {
        const files = await this.service.list(getAuthUser(req).companyId);
        res.status(HttpStatus.OK).json({
            success: true,
            files,
        });
    }

    async get(req: Request, res: Response) {
        const file = await this.service.getMetadata(
            String(req.params.id),
            getAuthUser(req).companyId,
        );
        res.status(HttpStatus.OK).json({
            success: true,
            file,
        });
    }

    async download(req: Request, res: Response) {
        const { file, buffer } = await this.service.download(
            String(req.params.id),
            getAuthUser(req).companyId,
        );
        res.status(HttpStatus.OK)
            .setHeader("X-Content-Type-Options", "nosniff")
            .setHeader("Content-Disposition", `inline; filename="${file.originalName}"`)
            .type(file.mimeType)
            .send(buffer);
    }

    async remove(req: Request, res: Response) {
        await this.service.remove(String(req.params.id), getAuthUser(req).companyId);
        res.status(HttpStatus.OK).json({
            success: true,
            message: FILE_MESSAGES.DELETED,
        });
    }
}

export const filesController = new FilesController();
