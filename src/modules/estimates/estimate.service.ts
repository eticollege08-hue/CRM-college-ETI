import { HttpStatus } from "#constants/http-status.constants.js";
import { projectsService } from "#modules/projects/projects.service.js";
import { ApiError } from "#utils/error.util.js";

import { ESTIMATE_MESSAGES } from "./estimate.constants.js";
import { estimateRepository } from "./estimate.repository.js";

import type { ProjectsService } from "#modules/projects/projects.service.js";
import type { EstimateRepository } from "./estimate.repository.js";
import type {
    EstimateCreateInput,
    EstimateUpdateInput,
    EstimateListQuery,
} from "./estimate.types.js";

export class EstimateService {
    constructor(
        private readonly repository: EstimateRepository = estimateRepository,
        private readonly projects: ProjectsService = projectsService,
    ) {}

    // In project scope `isActive` is the estimate's status in that project, not the global flag.
    async getProjectList(projectId: string, companyId: string) {
        await this.projects.getById(projectId, companyId);
        const estimates = await this.repository.getProjectList(projectId, companyId);
        return estimates.map(({ projects, ...estimate }) => ({
            ...estimate,
            isActive: projects.length > 0,
        }));
    }

    // Enabled (unless isActive is false) only in this project; every other project sees it disabled.
    async createForProject(
        projectId: string,
        data: EstimateCreateInput,
        createdBy: string,
        companyId: string,
    ) {
        await this.projects.getById(projectId, companyId);
        const estimate = await this.repository.createForProject(
            { ...data, createdBy, companyId },
            projectId,
        );
        return { ...estimate, isActive: data.isActive };
    }

    async setProjectStatus(
        projectId: string,
        estimateId: string,
        companyId: string,
        isActive: boolean,
    ) {
        await this.projects.getById(projectId, companyId);
        const estimate = await this.getById(estimateId, companyId);
        await this.repository.setProjectStatus(projectId, estimateId, companyId, isActive);
        return { ...estimate, isActive };
    }

    async create(data: EstimateCreateInput, createdBy: string, companyId: string) {
        return await this.repository.create({ ...data, createdBy, companyId });
    }

    async getById(id: string, companyId: string) {
        const estimate = await this.repository.getById(id, companyId);
        if (!estimate) {
            throw new ApiError(HttpStatus.NOT_FOUND, ESTIMATE_MESSAGES.NOT_FOUND);
        }
        return estimate;
    }

    async getList(query: EstimateListQuery, companyId: string) {
        return await this.repository.getList(query, companyId);
    }

    async update(id: string, companyId: string, data: EstimateUpdateInput) {
        await this.getById(id, companyId);
        return await this.repository.update(id, companyId, data);
    }

    async delete(id: string, companyId: string) {
        await this.getById(id, companyId);
        await this.repository.softDelete(id, companyId);
    }
}

export const estimateService = new EstimateService();
