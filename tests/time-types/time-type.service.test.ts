import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeService } from "../../src/modules/time-types/time-type.service.js";

import type { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const createdAt = new Date("2026-11-26T10:00:00.000Z");

function row(overrides: Partial<{ name: string; multiplier: string }> = {}) {
    return {
        id: TYPE_ID,
        name: overrides.name ?? "Work",
        multiplier: { toString: () => overrides.multiplier ?? "1.00" },
        createdAt,
    };
}

function makeService() {
    const repository = {
        getList: vi.fn(),
        getById: vi.fn(),
        findByName: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
    };
    const service = new TimeTypeService(repository as unknown as TimeTypeRepository);

    return { repository, service };
}

describe("TimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("returns the company types with numeric multipliers", async () => {
        const { repository, service } = makeService();
        repository.getList.mockResolvedValue([row({ multiplier: "0.80" })]);

        await expect(service.getAll(COMPANY_ID)).resolves.toEqual([
            { id: TYPE_ID, name: "Work", multiplier: 0.8, createdAt },
        ]);
        expect(repository.getList).toHaveBeenCalledWith(COMPANY_ID);
    });

    it("returns 404 for a type of another company", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: TIME_TYPE_MESSAGES.NOT_FOUND,
        });
    });

    it("creates a type when the name is free", async () => {
        const { repository, service } = makeService();
        repository.create.mockResolvedValue(row({ name: "Training" }));

        await service.create(COMPANY_ID, { name: "Training", multiplier: 1 });

        expect(repository.findByName).toHaveBeenCalledWith(COMPANY_ID, "Training");
        expect(repository.create).toHaveBeenCalledWith(COMPANY_ID, {
            name: "Training",
            multiplier: 1,
        });
    });

    it("rejects a duplicate name with 409, whatever the case", async () => {
        const { repository, service } = makeService();
        repository.findByName.mockResolvedValue({ id: "other" });

        await expect(
            service.create(COMPANY_ID, { name: "work", multiplier: 1 }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("changes the multiplier in place without creating a new version", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row({ multiplier: "1.50" }));

        const result = await service.update(COMPANY_ID, TYPE_ID, { multiplier: 1.5 });

        expect(repository.findByName).not.toHaveBeenCalled();
        expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, { multiplier: 1.5 });
        expect(repository.create).not.toHaveBeenCalled();
        expect(result.multiplier).toBe(1.5);
    });

    it("allows renaming to its own name but not to another type's name", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row());
        repository.findByName.mockResolvedValue({ id: TYPE_ID });

        await service.update(COMPANY_ID, TYPE_ID, { name: "WORK" });
        expect(repository.update).toHaveBeenCalled();

        repository.findByName.mockResolvedValue({ id: "other" });
        await expect(
            service.update(COMPANY_ID, TYPE_ID, { name: "Training" }),
        ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
    });

    it("returns 404 when updating a missing type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.update(COMPANY_ID, TYPE_ID, { name: "A" })).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("deletes a type for real", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());

        await service.delete(COMPANY_ID, TYPE_ID);

        expect(repository.delete).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID);
    });

    it("returns 404 when deleting a missing type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.delete(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
        expect(repository.delete).not.toHaveBeenCalled();
    });
});
