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
const tx = {} as Prisma.TransactionClient;
const createdAt = new Date("2026-12-02T10:00:00.000Z");

function row(overrides: Partial<{ id: string; name: string; multiplier: string }> = {}) {
    return {
        id: overrides.id ?? TYPE_ID,
        projectId: PROJECT_ID,
        name: overrides.name ?? "Work",
        multiplier: { toString: () => overrides.multiplier ?? "1.00" },
        createdAt,
    };
}

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        projectExists: vi.fn().mockResolvedValue(true),
        getActiveList: vi.fn(),
        getActiveById: vi.fn(),
        findActiveByName: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        rename: vi.fn(),
        deactivate: vi.fn(),
    };
    const service = new ProjectTimeTypeService(repository as unknown as ProjectTimeTypeRepository);

    return { repository, service };
}

describe("ProjectTimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists the active types of a project with numeric multipliers", async () => {
        const { repository, service } = makeService();
        repository.getActiveList.mockResolvedValue([row({ multiplier: "0.80" })]);

        await expect(service.getAll(COMPANY_ID, PROJECT_ID)).resolves.toEqual([
            { id: TYPE_ID, projectId: PROJECT_ID, name: "Work", multiplier: 0.8, createdAt },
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
            service.create(COMPANY_ID, PROJECT_ID, { name: "A", multiplier: 1 }),
        ).rejects.toMatchObject(expected);
        await expect(
            service.rename(COMPANY_ID, PROJECT_ID, TYPE_ID, { name: "A" }),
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

    it("returns 404 for a missing or inactive type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, PROJECT_ID, TYPE_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: PROJECT_TIME_TYPE_MESSAGES.NOT_FOUND,
        });
    });

    it("creates a type in the project when the name is free", async () => {
        const { repository, service } = makeService();
        repository.create.mockResolvedValue(row({ name: "Training" }));

        await service.create(COMPANY_ID, PROJECT_ID, { name: "Training", multiplier: 1 });

        expect(repository.findActiveByName).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            "Training",
            tx,
        );
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            { name: "Training", multiplier: 1 },
            tx,
        );
    });

    it("rejects a duplicate active name in the project with 409", async () => {
        const { repository, service } = makeService();
        repository.findActiveByName.mockResolvedValue({ id: "other" });

        await expect(
            service.create(COMPANY_ID, PROJECT_ID, { name: "work", multiplier: 1 }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PROJECT_TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
    });

    it("renames in place and allows keeping its own name", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.findActiveByName.mockResolvedValue({ id: TYPE_ID });
        repository.rename.mockResolvedValue(row({ name: "WORK" }));

        await service.rename(COMPANY_ID, PROJECT_ID, TYPE_ID, { name: "WORK" });

        expect(repository.rename).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, TYPE_ID, "WORK", tx);
        expect(repository.deactivate).not.toHaveBeenCalled();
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
            { name: "Work", multiplier: 1.5 },
            tx,
        );
        expect(result).toMatchObject({ id: "new", multiplier: 1.5 });
    });

    it("uses the new name in the multiplier version when it is provided", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.create.mockResolvedValue(row({ id: "new", name: "Crunch" }));

        await service.updateMultiplier(COMPANY_ID, PROJECT_ID, TYPE_ID, {
            multiplier: 2,
            name: "Crunch",
        });

        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            PROJECT_ID,
            { name: "Crunch", multiplier: 2 },
            tx,
        );
    });

    it("keeps the old version when the new name is taken", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.findActiveByName.mockResolvedValue({ id: "other" });

        await expect(
            service.updateMultiplier(COMPANY_ID, PROJECT_ID, TYPE_ID, { multiplier: 2, name: "X" }),
        ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
        expect(repository.deactivate).not.toHaveBeenCalled();
    });

    it("soft-deletes an active type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());

        await service.delete(COMPANY_ID, PROJECT_ID, TYPE_ID);

        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, PROJECT_ID, TYPE_ID, tx);
    });
});
