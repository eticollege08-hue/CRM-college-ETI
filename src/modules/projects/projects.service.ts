import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { PROJECT_MESSAGES } from "./projects.constants.js";
import { projectNotifications } from "./projects.notifications.js";
import { projectsRepository } from "./projects.repository.js";

import type { ProjectNotifications } from "./projects.notifications.js";
import type { ProjectsRepository, ProjectViewer } from "./projects.repository.js";
import type {
    ProjectCreateInput,
    ProjectUpdateInput,
    ProjectWriteUpdate,
} from "./projects.types.js";

export class ProjectsService {
    constructor(
        private readonly repository: ProjectsRepository = projectsRepository,
        private readonly notifications: ProjectNotifications = projectNotifications,
    ) {}

    // actor is the account making the change: it is told nothing about its own change.
    async create(data: ProjectCreateInput, companyId: string, actor?: ProjectViewer) {
        await this.assertAssignableEmployees(companyId, [data.ownerId, ...data.teamIds]);
        return await this.repository.create(
            data,
            companyId,
            actor
                ? (tx, project) =>
                      this.notifications.afterCreate(project, data.teamIds, actor.accountId, tx)
                : undefined,
        );
    }

    // Without a viewer (seeds, jobs) private projects are included.
    async getAll(companyId: string, viewer?: ProjectViewer) {
        return await this.repository.getAll(companyId, viewer);
    }

    async getById(id: string, companyId: string, viewer?: ProjectViewer) {
        const project = await this.repository.getById(id, companyId, undefined, viewer);
        if (!project) {
            throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_MESSAGES.NOT_FOUND);
        }

        return project;
    }

    async getTeamMembers(projectId: string, companyId: string) {
        return await this.repository.getTeamMembers(projectId, companyId);
    }

    async getProjectLinks(projectId: string, companyId: string) {
        return await this.repository.getProjectLinks(projectId, companyId);
    }

    async getProjectOwner(projectId: string, companyId: string) {
        return await this.repository.getProjectOwner(projectId, companyId);
    }

    async getAssignableEmployees(companyId: string) {
        return await this.repository.getAssignableEmployees(companyId);
    }

    async update(id: string, companyId: string, data: ProjectUpdateInput, actor?: ProjectViewer) {
        const current = await this.getById(id, companyId, actor);
        const employeeIds = [...(data.ownerId ? [data.ownerId] : []), ...(data.teamIds ?? [])];
        if (employeeIds.length > 0) await this.assertAssignableEmployees(companyId, employeeIds);

        // The Enable/Disable button still sends isActive; it pauses and resumes the project.
        const { isActive, ...rest } = data;
        const write: ProjectWriteUpdate =
            isActive === undefined ? rest : { ...rest, status: isActive ? "ACTIVE" : "ON_HOLD" };
        if (!actor) return await this.repository.update(id, companyId, write);

        const before = {
            ownerId: current.ownerId,
            status: current.status,
            teamIds: await this.repository.getTeamIds(id, companyId),
        };
        return await this.repository.update(id, companyId, write, (tx, project) =>
            this.notifications.afterUpdate(before, project, data.teamIds, actor.accountId, tx),
        );
    }

    private async assertAssignableEmployees(companyId: string, employeeIds: string[]) {
        const uniqueIds = [...new Set(employeeIds)];
        if (
            (await this.repository.getAssignableEmployeeIds(companyId, uniqueIds)).length !==
            uniqueIds.length
        ) {
            throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_MESSAGES.NOT_FOUND);
        }
    }

    async delete(id: string, companyId: string, confirmName: string, viewer?: ProjectViewer) {
        if (typeof confirmName !== "string" || confirmName.trim().length === 0) {
            throw new ApiError(HttpStatus.BAD_REQUEST, PROJECT_MESSAGES.CONFIRM_NAME_REQUIRED, [
                { field: "confirmName", message: PROJECT_MESSAGES.CONFIRM_NAME_REQUIRED },
            ]);
        }

        return await this.repository.transaction(async (tx) => {
            const project = await this.repository.getById(id, companyId, tx, viewer);
            if (!project) {
                throw new ApiError(HttpStatus.NOT_FOUND, PROJECT_MESSAGES.NOT_FOUND);
            }

            if (confirmName.trim() !== project.title) {
                throw new ApiError(HttpStatus.BAD_REQUEST, PROJECT_MESSAGES.CONFIRM_NAME_MISMATCH, [
                    { field: "confirmName", message: PROJECT_MESSAGES.CONFIRM_NAME_MISMATCH },
                ]);
            }

            return await this.repository.delete(id, companyId, tx);
        });
    }
}

export const projectsService = new ProjectsService();
