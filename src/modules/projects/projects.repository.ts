import prisma from "#config/prisma.config.js";

import type { Prisma, PrismaClient } from "@prisma/client";
import type { ProjectCreateInput, ProjectUpdateInput } from "./projects.types.js";

export class ProjectsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async create(data: ProjectCreateInput, companyId: string) {
        const { links, teamIds, deadline, ...projectData } = data;
        return await this.db.$transaction(async (tx) => {
            const project = await tx.project.create({
                data: {
                    ...projectData,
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
            return project;
        });
    }

    async getAll(companyId: string) {
        return await this.db.project.findMany({
            where: { companyId },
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
    ) {
        return await client.project.findUnique({ where: { id, companyId } });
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

    async update(id: string, companyId: string, data: ProjectUpdateInput) {
        const { links, teamIds, deadline, ...projectData } = data;
        return await this.db.$transaction(async (tx) => {
            const project = await tx.project.update({
                where: { id, companyId },
                data: {
                    ...projectData,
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
