import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PROJECT_TIME_TYPE_MESSAGES } from "../../src/modules/project-time-types/project-time-type.constants.js";
import { ProjectTimeTypeService } from "../../src/modules/project-time-types/project-time-type.service.js";
import { PROJECT_MESSAGES } from "../../src/modules/projects/projects.constants.js";

import type { Prisma } from "@prisma/client";
import type { ProjectTimeTypeRepository } from "../../src/modules/project-time-types/project-time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const COMPANY_TYPE_ID = "33333333-3333-4333-8333-333333333333";
const tx = {} as Prisma.TransactionClient;
const createdAt = new Date("2026-12-02T10:00:00.000Z");

function row(overrides: Partial<{ id: string; multiplier: string; isActive: boolean }> = {}) {
    return {
        id: overrides.id ?? TYPE_ID,
        projectId: PROJECT_ID,
        timeTypeId: COMPANY_TYPE_ID,
        multiplier: { toString: () => overrides.multiplier ?? "1.00" },
        createdAt,
        timeType: { name: "Work", codeName: "work", isActive: overrides.isActive ?? true },
    };
}

const workType = {
    type: "WORK",
    isActive: true,
    workPolicy: { defaultMultiplier: { toString: () => "1.50" } },
};

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        projectExists: vi.fn().mockResolvedValue(true),
        getCompanyType: vi.fn().mockResolvedValue(workType),
        getActiveList: vi.fn(),
        getActiveById: vi.fn(),
        findActiveByTimeType: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        deactivate: vi.fn(),
    };
    const service = new ProjectTimeTypeService(repository as unknown as ProjectTimeTypeRepository);

    return { repository, service };
}

describe("ProjectTimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists active versions with the company type's name and state", async () => {
        const { repository, service } = makeService();
        repository.getActiveList.mockResolvedValue([row({ multiplier: "0.80", isActive: false })]);

        await expect(service.getAll(COMPANY_ID, PROJECT_ID)).resolves.toEqual([
            {
                id: TYPE_ID,
                projectId: PROJECT_ID,
                timeTypeId: COMPANY_TYPE_ID,
                name: "Work",
                codeName: "work",
                timeTypeIsActive: false,
                multiplier: 0.8,
                createdAt,
            },
        ]);
        expect(repository.getActiveList).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, tx);
    });

    it("answers 404 for a project of another company on every operation", async () => {
        const { repository, service } = makeService();
        repository.projectExists.mockResolvedValue(false);
        const expected = { status: HttpStatus.NOT_FOUND, message: PROJECT_MESSAGES.NOT_FOUND };

        await expect(service.getAll(COMPANY_ID, PROJECT_ID)).rejects.toMatchObject(expected);
        await expect(service.getById(COMPANY_ID, PROJECT_ID, TYPE_ID)).rejects.toMatchObject(
            expected,
        );
        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID }),
        ).rejects.toMatchObject(expected);
        await expect(
            service.updateMultiplier(COMPANY_ID, PROJECT_ID, TYPE_ID, { multiplier: 2 }),
        ).rejects.toMatchObject(expected);
        await expect(service.delete(COMPANY_ID, PROJECT_ID, TYPE_ID)).rejects.toMatchObject(
            expected,
        );
        expect(repository.create).not.toHaveBeenCalled();
        expect(repository.deactivate).not.toHaveBeenCalled();
    });

    it("returns 404 for a missing or inactive version", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, PROJECT_ID, TYPE_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: PROJECT_TIME_TYPE_MESSAGES.NOT_FOUND,
        });
    });

    it("adds a company type with the multiplier sent by the client", async () => {
        const { repository, service } = makeService();
        repository.create.mockResolvedValue(row({ multiplier: "1.25" }));

        await service.create(COMPANY_ID, PROJECT_ID, {
            timeTypeId: COMPANY_TYPE_ID,
            multiplier: 1.25,
        });

        expect(repository.getCompanyType).toHaveBeenCalledWith(COMPANY_ID, COMPANY_TYPE_ID, tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            { timeTypeId: COMPANY_TYPE_ID, multiplier: 1.25 },
            tx,
        );
    });

    it("falls back to the work policy's default multiplier", async () => {
        const { repository, service } = makeService();
        repository.create.mockResolvedValue(row({ multiplier: "1.50" }));

        await service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID });

        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            { timeTypeId: COMPANY_TYPE_ID, multiplier: workType.workPolicy.defaultMultiplier },
            tx,
        );
    });

    it("returns 404 for a company type of another company", async () => {
        const { repository, service } = makeService();
        repository.getCompanyType.mockResolvedValue(null);

        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID }),
        ).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: PROJECT_TIME_TYPE_MESSAGES.NOT_FOUND,
        });
    });

    it("refuses LEAVE types with 422", async () => {
        const { repository, service } = makeService();
        repository.getCompanyType.mockResolvedValue({
            type: "LEAVE",
            isActive: true,
            workPolicy: null,
        });

        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID }),
        ).rejects.toMatchObject({
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            message: PROJECT_TIME_TYPE_MESSAGES.NOT_WORK_TYPE,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("refuses a switched-off company type with 409", async () => {
        const { repository, service } = makeService();
        repository.getCompanyType.mockResolvedValue({ ...workType, isActive: false });

        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PROJECT_TIME_TYPE_MESSAGES.TYPE_INACTIVE,
        });
    });

    it("refuses a company type that is already active in the project with 409", async () => {
        const { repository, service } = makeService();
        repository.findActiveByTimeType.mockResolvedValue({ id: "other" });

        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { timeTypeId: COMPANY_TYPE_ID }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PROJECT_TIME_TYPE_MESSAGES.ALREADY_ADDED,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("versions the multiplier: deactivates the old row and creates a new one", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.create.mockResolvedValue(row({ id: "new", multiplier: "1.50" }));

        const result = await service.updateMultiplier(COMPANY_ID, PROJECT_ID, TYPE_ID, {
            multiplier: 1.5,
        });

        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            { timeTypeId: COMPANY_TYPE_ID, multiplier: 1.5 },
            tx,
        );
        expect(result).toMatchObject({ id: "new", multiplier: 1.5 });
    });

    it("soft-deletes an active version", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());

        await service.delete(COMPANY_ID, PROJECT_ID, TYPE_ID);

        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);
    });
});
