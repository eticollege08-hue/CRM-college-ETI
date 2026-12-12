import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PROJECT_TIME_TYPE_MESSAGES } from "../../src/modules/project-time-types/project-time-type.constants.js";
import { ProjectTimeTypeRepository } from "../../src/modules/project-time-types/project-time-type.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const PROJECT_ID = "project-1";
const TYPE_ID = "type-1";

function makeRepository() {
    const projectTimeType = {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        createMany: vi.fn(),
        update: vi.fn(),
    };
    const project = { findFirst: vi.fn() };
    const timeType = { findFirst: vi.fn(), findMany: vi.fn() };
    const raw = { projectTimeType, project, timeType };
    const db = { ...raw, $transaction: vi.fn() };
    const repository = new ProjectTimeTypeRepository(db as unknown as PrismaClient);

    return { db, raw, repository, tx: raw as unknown as Prisma.TransactionClient };
}

function prismaError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("error", { code, clientVersion: "5" });
}

describe("ProjectTimeTypeRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("marks a new version as the active one of its company type", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.create(
            COMPANY_ID,
            PROJECT_ID,
            { timeTypeId: "company-type", multiplier: 0.8 },
            tx,
        );

        expect(raw.projectTimeType.create.mock.calls[0]?.[0].data).toEqual({
            timeTypeId: "company-type",
            multiplier: 0.8,
            companyId: COMPANY_ID,
            projectId: PROJECT_ID,
            activeTimeTypeId: "company-type",
        });
    });

    it("copies active company WORK types the project lacks with their default multiplier", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.timeType.findMany.mockResolvedValue([
            { id: "work", workPolicy: { defaultMultiplier: 1 } },
            { id: "overtime", workPolicy: { defaultMultiplier: 2 } },
        ]);

        const copied = await repository.copyCompanyDefaults(COMPANY_ID, PROJECT_ID, tx);

        expect(copied).toBe(2);
        expect(raw.timeType.findMany.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            type: "WORK",
            isActive: true,
            workPolicy: { isNot: null },
            projectTimeTypes: { none: { projectId: PROJECT_ID, isActive: true } },
        });
        expect(raw.projectTimeType.createMany).toHaveBeenCalledExactlyOnceWith({
            data: [
                {
                    companyId: COMPANY_ID,
                    projectId: PROJECT_ID,
                    timeTypeId: "work",
                    activeTimeTypeId: "work",
                    multiplier: 1,
                },
                {
                    companyId: COMPANY_ID,
                    projectId: PROJECT_ID,
                    timeTypeId: "overtime",
                    activeTimeTypeId: "overtime",
                    multiplier: 2,
                },
            ],
        });
    });

    it("writes nothing when the project already has every company type", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.timeType.findMany.mockResolvedValue([]);

        expect(await repository.copyCompanyDefaults(COMPANY_ID, PROJECT_ID, tx)).toBe(0);
        expect(raw.projectTimeType.createMany).not.toHaveBeenCalled();
    });

    it("releases the active slot on deactivate so old versions stay as history", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.deactivate(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);

        expect(raw.projectTimeType.update.mock.calls[0]?.[0].data).toEqual({
            isActive: false,
            activeTimeTypeId: null,
        });
    });

    it("reads the company type only within the company", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.getCompanyType(COMPANY_ID, "company-type", tx);

        expect(raw.timeType.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: "company-type",
            companyId: COMPANY_ID,
        });
    });

    it("reads only active types of the project in the company", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.getActiveList(COMPANY_ID, PROJECT_ID, tx);
        await repository.getActiveById(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);
        await repository.findActiveByTimeType(COMPANY_ID, PROJECT_ID, "company-type", tx);
        await repository.projectExists(COMPANY_ID, PROJECT_ID, tx);

        expect(raw.projectTimeType.findMany.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            projectId: PROJECT_ID,
            isActive: true,
        });
        expect(raw.projectTimeType.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: TYPE_ID,
            companyId: COMPANY_ID,
            projectId: PROJECT_ID,
            isActive: true,
        });
        expect(raw.projectTimeType.findFirst.mock.calls[1]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            projectId: PROJECT_ID,
            activeTimeTypeId: "company-type",
        });
        expect(raw.project.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: PROJECT_ID,
            companyId: COMPANY_ID,
        });
    });

    describe("transaction", () => {
        it("runs Serializable and retries serialization failures up to three attempts", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(prismaError("P2034"));

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PROJECT_TIME_TYPE_MESSAGES.TRANSACTION_CONFLICT,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(3);
            expect(db.$transaction.mock.calls[0]?.[1]).toEqual({
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            });
        });

        it("turns a unique violation into an already-added conflict", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(prismaError("P2002"));

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PROJECT_TIME_TYPE_MESSAGES.ALREADY_ADDED,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(1);
        });
    });
});
