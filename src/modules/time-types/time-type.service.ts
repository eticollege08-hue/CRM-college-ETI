import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { TIME_TYPE_MESSAGES } from "./time-type.constants.js";
import { timeTypeRepository } from "./time-type.repository.js";

import type { Prisma } from "@prisma/client";
import type { TimeTypeRepository } from "./time-type.repository.js";
import type {
    TimeTypeCreateInput,
    TimeTypeMultiplierInput,
    TimeTypeRenameInput,
} from "./time-type.types.js";

type TimeTypeRow = {
    id: string;
    name: string;
    multiplier: { toString(): string };
    createdAt: Date;
};

function serialize(row: TimeTypeRow) {
    return {
        id: row.id,
        name: row.name,
        multiplier: Number(row.multiplier.toString()),
        createdAt: row.createdAt,
    };
}

export class TimeTypeService {
    constructor(private readonly repository: TimeTypeRepository = timeTypeRepository) {}

    async getAll(companyId: string) {
        return (await this.repository.getActiveList(companyId)).map(serialize);
    }

    async getById(companyId: string, id: string) {
        const row = await this.repository.getActiveById(companyId, id);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return serialize(row);
    }

    // Internal only (not routed): historical time entries may point to inactive versions.
    async getByIdIncludingInactive(companyId: string, id: string) {
        const row = await this.repository.getById(companyId, id);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return { ...serialize(row), isActive: row.isActive };
    }

    async create(companyId: string, data: TimeTypeCreateInput) {
        return await this.repository.transaction(async (tx) => {
            await this.assertNameFree(companyId, data.name, null, tx);

            return serialize(await this.repository.create(companyId, data, tx));
        });
    }

    async rename(companyId: string, id: string, { name }: TimeTypeRenameInput) {
        return await this.repository.transaction(async (tx) => {
            await this.getActiveOrThrow(companyId, id, tx);
            await this.assertNameFree(companyId, name, id, tx);

            return serialize(await this.repository.rename(companyId, id, name, tx));
        });
    }

    // The old row stays inactive so existing time entries keep the multiplier they were recorded with.
    async updateMultiplier(companyId: string, id: string, data: TimeTypeMultiplierInput) {
        return await this.repository.transaction(async (tx) => {
            const current = await this.getActiveOrThrow(companyId, id, tx);
            const name = data.name ?? current.name;
            await this.assertNameFree(companyId, name, id, tx);

            await this.repository.deactivate(companyId, id, tx);
            const created = await this.repository.create(
                companyId,
                { name, multiplier: data.multiplier },
                tx,
            );

            return serialize(created);
        });
    }

    async delete(companyId: string, id: string) {
        await this.repository.transaction(async (tx) => {
            await this.getActiveOrThrow(companyId, id, tx);
            await this.repository.deactivate(companyId, id, tx);
        });
    }

    private async getActiveOrThrow(companyId: string, id: string, tx: Prisma.TransactionClient) {
        const row = await this.repository.getActiveById(companyId, id, tx);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return row;
    }

    private async assertNameFree(
        companyId: string,
        name: string,
        exceptId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        const existing = await this.repository.findActiveByName(companyId, name, tx);
        if (existing && existing.id !== exceptId) {
            throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
        }
    }
}

export const timeTypeService = new TimeTypeService();
