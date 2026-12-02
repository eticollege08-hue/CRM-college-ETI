import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { toNameKey } from "#modules/time-types/time-type.repository.js";
import { ApiError } from "#utils/error.util.js";

import {
    PROJECT_TIME_TYPE_MESSAGES,
    PROJECT_TIME_TYPE_TRANSACTION_MAX_ATTEMPTS,
} from "./project-time-type.constants.js";

import type { PrismaClient } from "@prisma/client";

const projectTimeTypeSelect = {
    id: true,
    projectId: true,
    name: true,
    multiplier: true,
    createdAt: true,
} satisfies Prisma.ProjectTimeTypeSelect;

export class ProjectTimeTypeRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < PROJECT_TIME_TYPE_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // The only unique key besides id is the active name within the project.
                if (error.code === "P2002") {
                    throw new ApiError(HttpStatus.CONFLICT, PROJECT_TIME_TYPE_MESSAGES.NAME_TAKEN);
                }
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, PROJECT_TIME_TYPE_MESSAGES.TRANSACTION_CONFLICT);
    }

    async projectExists(companyId: string, projectId: string, tx: Prisma.TransactionClient) {
        const project = await tx.project.findFirst({
            where: { id: projectId, companyId },
            select: { id: true },
        });

        return project !== null;
    }

    async getActiveList(companyId: string, projectId: string, tx: Prisma.TransactionClient) {
        return await tx.projectTimeType.findMany({
            where: { companyId, projectId, isActive: true },
            select: projectTimeTypeSelect,
            orderBy: [{ name: "asc" }, { id: "asc" }],
        });
    }

    async getActiveById(
        companyId: string,
        projectId: string,
        id: string,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.findFirst({
            where: { id, companyId, projectId, isActive: true },
            select: projectTimeTypeSelect,
        });
    }

    async findActiveByName(
        companyId: string,
        projectId: string,
        name: string,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.findFirst({
            where: { companyId, projectId, activeName: toNameKey(name) },
            select: { id: true },
        });
    }

    async create(
        companyId: string,
        projectId: string,
        data: { name: string; multiplier: number },
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.create({
            data: { ...data, companyId, projectId, activeName: toNameKey(data.name) },
            select: projectTimeTypeSelect,
        });
    }

    async rename(
        companyId: string,
        projectId: string,
        id: string,
        name: string,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.update({
            where: { id, companyId, projectId },
            data: { name, activeName: toNameKey(name) },
            select: projectTimeTypeSelect,
        });
    }

    async deactivate(
        companyId: string,
        projectId: string,
        id: string,
        tx: Prisma.TransactionClient,
    ) {
        await tx.projectTimeType.update({
            where: { id, companyId, projectId },
            data: { isActive: false, activeName: null },
        });
    }
}

export const projectTimeTypeRepository = new ProjectTimeTypeRepository();
