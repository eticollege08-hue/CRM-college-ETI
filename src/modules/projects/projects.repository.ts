import prisma from "#config/prisma.config.js";
import { projectTimeTypeRepository } from "#modules/project-time-types/project-time-type.repository.js";

import type { Prisma, PrismaClient, Project, ProjectStatus, Role } from "@prisma/client";
import type { ProjectTimeTypeRepository } from "#modules/project-time-types/project-time-type.repository.js";
import type { ProjectCreateInput, ProjectWriteUpdate } from "./projects.types.js";

// Who reads projects; without one (seeds, internal jobs) every company project is visible.
export type ProjectViewer = { role: Role; accountId: string };

// Runs inside the write transaction, so notifications roll back with the change.
type AfterWrite = (tx: Prisma.TransactionClient, project: Project) => Promise<void>;

// Private projects: OWNER and HR see all, everyone else only those they own or work on.
export function projectVisibility(viewer?: ProjectViewer): Prisma.ProjectWhereInput {
    if (!viewer || viewer.role === "OWNER" || viewer.role === "HR") return {};
    const self = { userAccount: { id: viewer.accountId } };
    return {
        OR: [{ isPrivate: false }, { owner: self }, { memberships: { some: { employee: self } } }],
    };
}

const isActiveFor = (status: ProjectStatus) => status === "ACTIVE";

export class ProjectsRepository {
    constructor(
        private readonly db: PrismaClient = prisma,
        private readonly timeTypes: ProjectTimeTypeRepository = projectTimeTypeRepository,
    ) {}

    async create(data: ProjectCreateInput, companyId: string, afterWrite?: AfterWrite) {
        const { links, teamIds, deadline, ...projectData } = data;
        return await this.db.$transaction(async (tx) => {
            const project = await tx.project.create({
                data: {
                    ...projectData,
                    isActive: isActiveFor(projectData.status),
                    companyId,
                    budget: data.budget,
                    deadline: deadline ? new Date(`${deadline}T00:00:00.000Z`) : null,
                },
            });
            if (links.length) {
                await tx.projectLink.createMany({
                    data: links.map((url, sortOrder) => ({
                        projectId: project.id,
                        companyId,
                        url,
                        sortOrder,
                    })),
                });
            }
            if (teamIds.length) {
                await tx.employeeProject.createMany({
                    data: teamIds.map((employeeId) => ({
                        projectId: project.id,
                        employeeId,
                        companyId,
                    })),
                });
            }
            // A new project starts with the company hour rates as its own copy.
            await this.timeTypes.copyCompanyDefaults(companyId, project.id, tx);
            await afterWrite?.(tx, project);
            return project;
        });
    }

    async getAll(companyId: string, viewer?: ProjectViewer) {
        return await this.db.project.findMany({
            where: { companyId, ...projectVisibility(viewer) },
            include: {
                memberships: {
                    select: { employee: { select: { id: true, fullName: true } } },
                },
            },
            orderBy: [{ title: "asc" }, { id: "asc" }],
        });
    }

    async getById(
        id: string,
        companyId: string,
        client: Prisma.TransactionClient | PrismaClient = this.db,
        viewer?: ProjectViewer,
    ) {
        return await client.project.findFirst({
            where: { id, companyId, ...projectVisibility(viewer) },
        });
    }

    async getTeamIds(projectId: string, companyId: string) {
        const rows = await this.db.employeeProject.findMany({
            where: { projectId, companyId },
            select: { employeeId: true },
        });
        return rows.map(({ employeeId }) => employeeId);
    }

    // Accounts of the given employees; notifications skip inactive ones themselves.
    async getAccountIds(
        companyId: string,
        employeeIds: string[],
        client: Prisma.TransactionClient | PrismaClient = this.db,
    ) {
        if (!employeeIds.length) return [];
        const rows = await client.userAccount.findMany({
            where: { companyId, employeeId: { in: employeeIds } },
            select: { id: true },
        });
        return rows.map(({ id }) => id);
    }

    // Open projects of live companies whose deadline is one of the given days.
    async getWithDeadlineOn(deadlines: Date[]) {
        return await this.db.project.findMany({
            where: {
                deadline: { in: deadlines },
                status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] },
                company: { deletedAt: null },
            },
            select: {
                id: true,
                title: true,
                companyId: true,
                deadline: true,
                ownerId: true,
                memberships: { select: { employeeId: true } },
            },
        });
    }

    async getTeamMembers(projectId: string, companyId: string) {
        return await this.db.employeeProject.findMany({
            where: { projectId, companyId },
            select: {
                employee: {
                    select: { id: true, fullName: true, position: true },
                },
            },
        });
    }

    async getProjectLinks(projectId: string, companyId: string) {
        return await this.db.projectLink.findMany({
            where: { projectId, companyId },
            orderBy: { sortOrder: "asc" },
            select: { id: true, url: true },
        });
    }

    async getProjectOwner(projectId: string, companyId: string) {
        const project = await this.db.project.findUnique({
            where: { id: projectId, companyId },
            select: {
                owner: { select: { id: true, fullName: true, position: true } },
            },
        });
        return project?.owner ?? null;
    }

    async getAssignableEmployees(companyId: string) {
        return await this.db.employee.findMany({
            where: { companyId, deletedAt: null },
            orderBy: [{ fullName: "asc" }, { id: "asc" }],
            select: {
                id: true,
                fullName: true,
                position: true,
                userAccount: { select: { email: true, roleKey: true } },
            },
        });
    }

    async getAssignableEmployeeIds(companyId: string, employeeIds: string[]) {
        return await this.db.employee.findMany({
            where: { companyId, deletedAt: null, id: { in: employeeIds } },
            select: { id: true },
        });
    }

    async update(id: string, companyId: string, data: ProjectWriteUpdate, afterWrite?: AfterWrite) {
        const { links, teamIds, deadline, ...projectData } = data;
        return await this.db.$transaction(async (tx) => {
            const project = await tx.project.update({
                where: { id, companyId },
                data: {
                    ...projectData,
                    ...(projectData.status === undefined
                        ? {}
                        : { isActive: isActiveFor(projectData.status) }),
                    ...(deadline === undefined
                        ? {}
                        : { deadline: deadline ? new Date(`${deadline}T00:00:00.000Z`) : null }),
                },
            });
            if (links !== undefined) {
                await tx.projectLink.deleteMany({ where: { projectId: id, companyId } });
                if (links.length) {
                    await tx.projectLink.createMany({
                        data: links.map((url, sortOrder) => ({
                            projectId: id,
                            companyId,
                            url,
                            sortOrder,
                        })),
                    });
                }
            }
            if (teamIds !== undefined) {
                await tx.employeeProject.deleteMany({ where: { projectId: id, companyId } });
                if (teamIds.length) {
                    await tx.employeeProject.createMany({
                        data: teamIds.map((employeeId) => ({
                            projectId: id,
                            employeeId,
                            companyId,
                        })),
                    });
                }
            }
            await afterWrite?.(tx, project);
            return project;
        });
    }

    async delete(
        id: string,
        companyId: string,
        client: Prisma.TransactionClient | PrismaClient = this.db,
    ) {
        return await client.project.delete({ where: { id, companyId } });
    }

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        return await this.db.$transaction(operation);
    }
}

export const projectsRepository = new ProjectsRepository();
