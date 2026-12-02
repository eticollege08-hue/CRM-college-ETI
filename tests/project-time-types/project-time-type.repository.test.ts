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
        update: vi.fn(),
    };
    const project = { findFirst: vi.fn() };
    const raw = { projectTimeType, project };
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

    it("stores the lower-cased active name on create and rename", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.create(
            COMPANY_ID,
            PROJECT_ID,
            { name: "Paid Day Off", multiplier: 0.8 },
            tx,
        );
        await repository.rename(COMPANY_ID, PROJECT_ID, TYPE_ID, "Day Off", tx);

        expect(raw.projectTimeType.create.mock.calls[0]?.[0].data).toEqual({
            name: "Paid Day Off",
            multiplier: 0.8,
            companyId: COMPANY_ID,
            projectId: PROJECT_ID,
            activeName: "paid day off",
        });
        expect(raw.projectTimeType.update.mock.calls[0]?.[0]).toMatchObject({
            where: { id: TYPE_ID, companyId: COMPANY_ID, projectId: PROJECT_ID },
            data: { name: "Day Off", activeName: "day off" },
        });
    });

    it("releases the active name on deactivate so old versions keep their name", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.deactivate(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);

        expect(raw.projectTimeType.update.mock.calls[0]?.[0].data).toEqual({
            isActive: false,
            activeName: null,
        });
    });

    it("reads only active types of the project in the company", async () => {
        const { raw, repository, tx } = makeRepository();

        await repository.getActiveList(COMPANY_ID, PROJECT_ID, tx);
        await repository.getActiveById(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);
        await repository.findActiveByName(COMPANY_ID, PROJECT_ID, "Work", tx);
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
            activeName: "work",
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

        it("turns a unique violation into a name conflict", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(prismaError("P2002"));

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PROJECT_TIME_TYPE_MESSAGES.NAME_TAKEN,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(1);
        });
    });
});
