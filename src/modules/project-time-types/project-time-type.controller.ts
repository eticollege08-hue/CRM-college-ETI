import { HttpStatus } from "#constants/http-status.constants.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PROJECT_TIME_TYPE_MESSAGES } from "./project-time-type.constants.js";
import { projectTimeTypeService } from "./project-time-type.service.js";

import type { Request, Response } from "express";
import type { ProjectTimeTypeService } from "./project-time-type.service.js";

export class ProjectTimeTypeController {
    constructor(private readonly service: ProjectTimeTypeService = projectTimeTypeService) {
        this.getAll = this.getAll.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.rename = this.rename.bind(this);
        this.updateMultiplier = this.updateMultiplier.bind(this);
        this.delete = this.delete.bind(this);
    }

    async getAll(req: Request, res: Response) {
        const timeTypes = await this.service.getAll(
            getAuthUser(req).companyId,
            String(req.params.projectId),
        );

        res.status(HttpStatus.OK).json({ success: true, timeTypes });
    }

    async getById(req: Request, res: Response) {
        const timeType = await this.service.getById(
            getAuthUser(req).companyId,
            String(req.params.projectId),
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({ success: true, timeType });
    }

    async create(req: Request, res: Response) {
        const timeType = await this.service.create(
            getAuthUser(req).companyId,
            String(req.params.projectId),
            req.body,
        );

        res.status(HttpStatus.CREATED).json({
            success: true,
            message: PROJECT_TIME_TYPE_MESSAGES.CREATED,
            timeType,
        });
    }

    async rename(req: Request, res: Response) {
        const timeType = await this.service.rename(
            getAuthUser(req).companyId,
            String(req.params.projectId),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PROJECT_TIME_TYPE_MESSAGES.RENAMED,
            timeType,
        });
    }

    async updateMultiplier(req: Request, res: Response) {
        const timeType = await this.service.updateMultiplier(
            getAuthUser(req).companyId,
            String(req.params.projectId),
            String(req.params.id),
            req.body,
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PROJECT_TIME_TYPE_MESSAGES.MULTIPLIER_UPDATED,
            timeType,
        });
    }

    async delete(req: Request, res: Response) {
        await this.service.delete(
            getAuthUser(req).companyId,
            String(req.params.projectId),
            String(req.params.id),
        );

        res.status(HttpStatus.OK).json({
            success: true,
            message: PROJECT_TIME_TYPE_MESSAGES.DELETED,
        });
    }
}

export const projectTimeTypeController = new ProjectTimeTypeController();
