import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";
import { timeTypeRepository } from "./time-type.repository.js";

import type { TimeTypeCategory } from "@prisma/client";
import type { TimeTypeRepository } from "./time-type.repository.js";
import type { TimeTypeUpdateInput } from "./time-type.types.js";

type TimeTypeRow = {
    id: string;
    type: TimeTypeCategory;
    name: string;
    codeName: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    workPolicy: { defaultMultiplier: { toString(): string } } | null;
};

export function serializeTimeType(row: TimeTypeRow) {
    return {
        id: row.id,
        type: row.type,
        name: row.name,
        codeName: row.codeName,
        isActive: row.isActive,
        // Only a suggestion for projects; LEAVE types have none.
        defaultMultiplier: row.workPolicy
            ? Number(row.workPolicy.defaultMultiplier.toString())
            : null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

// Company catalogue of WORK and LEAVE types. Types come from the seed; they are renamed or
// switched off here, never created or deleted, so every record pointing to one keeps it.
export class TimeTypeService {
    constructor(private readonly repository: TimeTypeRepository = timeTypeRepository) {}

    async getAll(companyId: string) {
        return (await this.repository.getList(companyId)).map(serializeTimeType);
    }

    async getById(companyId: string, id: string) {
        return serializeTimeType(await this.getOrThrow(companyId, id));
    }

    async update(companyId: string, id: string, data: TimeTypeUpdateInput) {
        const current = await this.getOrThrow(companyId, id);
        if (data.defaultMultiplier !== undefined && !current.workPolicy) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_TYPE_MESSAGES.NOT_WORK_TYPE);
        }
        if (data.name !== undefined) await this.assertNameFree(companyId, data.name, id);

        return serializeTimeType(await this.repository.update(companyId, id, data));
    }

    private async getOrThrow(companyId: string, id: string) {
        const row = await this.repository.getById(companyId, id);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return row;
    }

    private async assertNameFree(companyId: string, name: string, exceptId: string) {
        const existing = await this.repository.findByName(companyId, name);
        if (existing && existing.id !== exceptId) {
            throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
        }
    }
}

export const timeTypeService = new TimeTypeService();
