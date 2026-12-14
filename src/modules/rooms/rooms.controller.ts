import { HttpStatus } from "#constants/http-status.constants.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { ROOM_MESSAGES } from "./rooms.constants.js";
import { roomDeleteQuerySchema, roomListQuerySchema } from "./rooms.schema.js";
import { roomsService } from "./rooms.service.js";

import type { Request, Response } from "express";
import type { ParamsDictionary } from "express-serve-static-core";
import type { RoomsService } from "./rooms.service.js";
import type { RoomCreateInput, RoomUpdateInput } from "./rooms.types.js";

export class RoomsController {
    constructor(private readonly service: RoomsService = roomsService) {
        this.getAll = this.getAll.bind(this);
        this.getTags = this.getTags.bind(this);
        this.getById = this.getById.bind(this);
        this.create = this.create.bind(this);
        this.update = this.update.bind(this);
        this.delete = this.delete.bind(this);
    }

    async getAll(req: Request, res: Response) {
        const { companyId } = getAuthUser(req);
        const filters = roomListQuerySchema.parse(req.query);
        const [rooms, tags] = await Promise.all([
            this.service.getAll(companyId, filters),
            this.service.getTagCatalog(companyId),
        ]);
        res.status(HttpStatus.OK).json({ success: true, rooms, tags });
    }

    async getTags(req: Request, res: Response) {
        const { companyId } = getAuthUser(req);
        const tags = await this.service.getTagCatalog(companyId);
        res.status(HttpStatus.OK).json({ success: true, tags });
    }

    async getById(req: Request, res: Response) {
        const { companyId } = getAuthUser(req);
        const { id } = uuidSchema.parse(req.params);
        const room = await this.service.getById(id, companyId);
        res.status(HttpStatus.OK).json({ success: true, room });
    }

    async create(req: Request<ParamsDictionary, unknown, RoomCreateInput>, res: Response) {
        const { companyId } = getAuthUser(req);
        const room = await this.service.create(req.body, companyId);
        res.status(HttpStatus.CREATED).json({
            success: true,
            message: ROOM_MESSAGES.CREATED,
            room,
        });
    }

    async update(req: Request<ParamsDictionary, unknown, RoomUpdateInput>, res: Response) {
        const { companyId } = getAuthUser(req);
        const { id } = uuidSchema.parse(req.params);
        const room = await this.service.update(id, req.body, companyId);
        res.status(HttpStatus.OK).json({
            success: true,
            message: ROOM_MESSAGES.UPDATED,
            room,
        });
    }

    async delete(req: Request, res: Response) {
        const { companyId } = getAuthUser(req);
        const { id } = uuidSchema.parse(req.params);
        const { confirm } = roomDeleteQuerySchema.parse(req.query);
        await this.service.delete(id, companyId, confirm);
        res.status(HttpStatus.OK).json({
            success: true,
            message: ROOM_MESSAGES.DELETED,
        });
    }
}

export const roomsController = new RoomsController();
