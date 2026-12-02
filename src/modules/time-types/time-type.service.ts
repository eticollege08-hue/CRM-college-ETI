import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";
import { timeTypeRepository } from "./time-type.repository.js";

import type { TimeTypeRepository } from "./time-type.repository.js";
import type { TimeTypeCreateInput, TimeTypeUpdateInput } from "./time-type.types.js";

type TimeTypeRow = {
    id: string;
    name: string;
    multiplier: { toString(): string };
    createdAt: Date;
};

export function serializeTimeType(row: TimeTypeRow) {
    return {
        id: row.id,
        name: row.name,
        multiplier: Number(row.multiplier.toString()),
        createdAt: row.createdAt,
    };
}

// Company preset of hour types. Projects get a one-time copy when they are created; nothing
// else points to these rows, so they are edited and deleted in place.
export class TimeTypeService {
    constructor(private readonly repository: TimeTypeRepository = timeTypeRepository) {}

    async getAll(companyId: string) {
        return (await this.repository.getList(companyId)).map(serializeTimeType);
    }

    async getById(companyId: string, id: string) {
        return serializeTimeType(await this.getOrThrow(companyId, id));
    }

    async create(companyId: string, data: TimeTypeCreateInput) {
        await this.assertNameFree(companyId, data.name, null);

        return serializeTimeType(await this.repository.create(companyId, data));
    }

    async update(companyId: string, id: string, data: TimeTypeUpdateInput) {
        await this.getOrThrow(companyId, id);
        if (data.name !== undefined) await this.assertNameFree(companyId, data.name, id);

        return serializeTimeType(await this.repository.update(companyId, id, data));
    }

    async delete(companyId: string, id: string) {
        await this.getOrThrow(companyId, id);
        await this.repository.delete(companyId, id);
    }

    private async getOrThrow(companyId: string, id: string) {
        const row = await this.repository.getById(companyId, id);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return row;
    }

    private async assertNameFree(companyId: string, name: string, exceptId: string | null) {
        const existing = await this.repository.findByName(companyId, name);
        if (existing && existing.id !== exceptId) {
            throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
        }
    }
}

export const timeTypeService = new TimeTypeService();
