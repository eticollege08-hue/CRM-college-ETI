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
} from "./project-time-type.types.js";

type ProjectTimeTypeRow = {
    id: string;
    projectId: string;
    timeTypeId: string;
    multiplier: { toString(): string };
    createdAt: Date;
    timeType: { name: string; codeName: string; isActive: boolean };
};

function serialize(row: ProjectTimeTypeRow) {
    return {
        id: row.id,
        projectId: row.projectId,
        timeTypeId: row.timeTypeId,
        // Name and code always come from the company type.
        name: row.timeType.name,
        codeName: row.timeType.codeName,
        // Hours cannot be logged while the company type is switched off.
        timeTypeIsActive: row.timeType.isActive,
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
            const companyType = await this.repository.getCompanyType(
                companyId,
                data.timeTypeId,
                tx,
            );
            if (!companyType) {
                throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_TIME_TYPE_MESSAGES.NOT_FOUND);
            }
            if (companyType.type !== "WORK" || !companyType.workPolicy) {
                throw new ApiError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    PROJECT_TIME_TYPE_MESSAGES.NOT_WORK_TYPE,
                );
            }
            if (!companyType.isActive) {
                throw new ApiError(HttpStatus.CONFLICT, PROJECT_TIME_TYPE_MESSAGES.TYPE_INACTIVE);
            }
            if (
                await this.repository.findActiveByTimeType(
                    companyId,
                    projectId,
                    data.timeTypeId,
                    tx,
                )
            ) {
                throw new ApiError(HttpStatus.CONFLICT, PROJECT_TIME_TYPE_MESSAGES.ALREADY_ADDED);
            }

            const multiplier = data.multiplier ?? companyType.workPolicy.defaultMultiplier;

            return serialize(
                await this.repository.create(
                    companyId,
                    projectId,
                    { timeTypeId: data.timeTypeId, multiplier },
                    tx,
                ),
            );
        });
    }

    // The old row stays inactive so entries already logged keep the multiplier they were recorded with.
    async updateMultiplier(
        companyId: string,
        projectId: string,
        id: string,
        { multiplier }: ProjectTimeTypeMultiplierInput,
    ) {
        return await this.repository.transaction(async (tx) => {
            await this.assertProject(companyId, projectId, tx);
            const current = await this.getActiveOrThrow(companyId, projectId, id, tx);

            await this.repository.deactivate(companyId, projectId, id, tx);

            return serialize(
                await this.repository.create(
                    companyId,
                    projectId,
                    { timeTypeId: current.timeTypeId, multiplier },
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
}

export const projectTimeTypeService = new ProjectTimeTypeService();
