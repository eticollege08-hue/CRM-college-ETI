import { HttpStatus } from "#constants/http-status.constants.js";
import { PROJECT_MESSAGES } from "#modules/projects/projects.constants.js";
import { ApiError } from "#utils/error.util.js";

import { PROJECT_TIME_TYPE_MESSAGES } from "./project-time-type.constants.js";
import { projectTimeTypeRepository } from "./project-time-type.repository.js";

import type { Prisma } from "@prisma/client";
import type { ProjectTimeTypeRepository } from "./project-time-type.repository.js";
import type {
    ProjectTimeTypeCreateInput,
    ProjectTimeTypeMultiplierInput,
    ProjectTimeTypeRenameInput,
} from "./project-time-type.types.js";

type ProjectTimeTypeRow = {
    id: string;
    projectId: string;
    name: string;
    multiplier: { toString(): string };
    createdAt: Date;
};

function serialize(row: ProjectTimeTypeRow) {
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        multiplier: Number(row.multiplier.toString()),
        createdAt: row.createdAt,
    };
}

export class ProjectTimeTypeService {
    constructor(
        private readonly repository: ProjectTimeTypeRepository = projectTimeTypeRepository,
    ) {}

    async getAll(companyId: string, projectId: string) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);

            return (await this.repository.getActiveList(companyId, projectId, tx)).map(serialize);
        });
    }

    async getById(companyId: string, projectId: string, id: string) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);

            return serialize(await this.getActiveOrThrow(companyId, projectId, id, tx));
        });
    }

    async create(companyId: string, projectId: string, data: ProjectTimeTypeCreateInput) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);
            await this.assertNameFree(companyId, projectId, data.name, null, tx);

            return serialize(await this.repository.create(companyId, projectId, data, tx));
        });
    }

    async rename(
        companyId: string,
        projectId: string,
        id: string,
        { name }: ProjectTimeTypeRenameInput,
    ) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);
            await this.getActiveOrThrow(companyId, projectId, id, tx);
            await this.assertNameFree(companyId, projectId, name, id, tx);

            return serialize(await this.repository.rename(companyId, projectId, id, name, tx));
        });
    }

    // The old row stays inactive so entries already logged keep the multiplier they were recorded with.
    async updateMultiplier(
        companyId: string,
        projectId: string,
        id: string,
        data: ProjectTimeTypeMultiplierInput,
    ) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);
            const current = await this.getActiveOrThrow(companyId, projectId, id, tx);
            const name = data.name ?? current.name;
            await this.assertNameFree(companyId, projectId, name, id, tx);

            await this.repository.deactivate(companyId, projectId, id, tx);

            return serialize(
                await this.repository.create(
                    companyId,
                    projectId,
                    { name, multiplier: data.multiplier },
                    tx,
                ),
            );
        });
    }

    async delete(companyId: string, projectId: string, id: string) {
        await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);
            await this.getActiveOrThrow(companyId, projectId, id, tx);
            await this.repository.deactivate(companyId, projectId, id, tx);
        });
    }

    private async assertProject(
        companyId: string,
        projectId: string,
        tx: Prisma.TransactionClient,
    ) {
        if (!(await this.repository.projectExists(companyId, projectId, tx))) {
            throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_MESSAGES.NOT_FOUND);
        }
    }

    private async getActiveOrThrow(
        companyId: string,
        projectId: string,
        id: string,
        tx: Prisma.TransactionClient,
    ) {
        const row = await this.repository.getActiveById(companyId, projectId, id, tx);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_TIME_TYPE_MESSAGES.NOT_FOUND);

        return row;
    }

    private async assertNameFree(
        companyId: string,
        projectId: string,
        name: string,
        exceptId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        const existing = await this.repository.findActiveByName(companyId, projectId, name, tx);
        if (existing && existing.id !== exceptId) {
            throw new ApiError(HttpStatus.CONFLICT, PROJECT_TIME_TYPE_MESSAGES.NAME_TAKEN);
        }
    }
}

export const projectTimeTypeService = new ProjectTimeTypeService();
