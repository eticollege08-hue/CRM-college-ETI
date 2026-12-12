import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    PROJECT_TIME_TYPE_MESSAGES,
    PROJECT_TIME_TYPE_TRANSACTION_MAX_ATTEMPTS,
} from "./project-time-type.constants.js";

import type { PrismaClient } from "@prisma/client";

const projectTimeTypeSelect = {
    id: true,
    projectId: true,
    timeTypeId: true,
    multiplier: true,
    createdAt: true,
    timeType: { select: { name: true, codeName: true, isActive: true } },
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
                // The only unique key besides id is one active version per company type.
                if (error.code === "P2002") {
                    throw new ApiError(
                        HttpStatus.CONFLICT,
                        PROJECT_TIME_TYPE_MESSAGES.ALREADY_ADDED,
                    );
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

    async getCompanyType(companyId: string, timeTypeId: string, tx: Prisma.TransactionClient) {
        return await tx.timeType.findFirst({
            where: { id: timeTypeId, companyId },
            select: {
                type: true,
                isActive: true,
                workPolicy: { select: { defaultMultiplier: true } },
            },
        });
    }

    async getActiveList(companyId: string, projectId: string, tx: Prisma.TransactionClient) {
        return await tx.projectTimeType.findMany({
            where: { companyId, projectId, isActive: true },
            select: projectTimeTypeSelect,
            orderBy: [{ timeType: { name: "asc" } }, { id: "asc" }],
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

    async findActiveByTimeType(
        companyId: string,
        projectId: string,
        timeTypeId: string,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.findFirst({
            where: { companyId, projectId, activeTimeTypeId: timeTypeId },
            select: { id: true },
        });
    }

    async create(
        companyId: string,
        projectId: string,
        data: { timeTypeId: string; multiplier: Prisma.Decimal | number },
        tx: Prisma.TransactionClient,
    ) {
        return await tx.projectTimeType.create({
            data: { ...data, companyId, projectId, activeTimeTypeId: data.timeTypeId },
            select: projectTimeTypeSelect,
        });
    }

    // Copies every active company WORK type the project does not have yet, with the company's
    // default multiplier. The rows are the project's own from then on: later changes to the
    // company default never reach them.
    async copyCompanyDefaults(companyId: string, projectId: string, tx: Prisma.TransactionClient) {
        const types = await tx.timeType.findMany({
            where: {
                companyId,
                type: "WORK",
                isActive: true,
                workPolicy: { isNot: null },
                projectTimeTypes: { none: { projectId, isActive: true } },
            },
            select: { id: true, workPolicy: { select: { defaultMultiplier: true } } },
        });
        const rows = types.flatMap(({ id, workPolicy }) =>
            workPolicy
                ? [
                      {
                          companyId,
                          projectId,
                          timeTypeId: id,
                          activeTimeTypeId: id,
                          multiplier: workPolicy.defaultMultiplier,
                      },
                  ]
                : [],
        );
        if (rows.length) await tx.projectTimeType.createMany({ data: rows });

        return rows.length;
    }

    async deactivate(
        companyId: string,
        projectId: string,
        id: string,
        tx: Prisma.TransactionClient,
    ) {
        await tx.projectTimeType.update({
            where: { id, companyId, projectId },
            data: { isActive: false, activeTimeTypeId: null },
        });
    }
}

export const projectTimeTypeRepository = new ProjectTimeTypeRepository();
