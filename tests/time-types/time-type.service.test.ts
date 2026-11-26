import { afterEach, describe, expect, it, vi } from "vitest";

import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeService } from "../../src/modules/time-types/time-type.service.js";

import type { Prisma } from "@prisma/client";
import type { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const tx = {} as Prisma.TransactionClient;
const createdAt = new Date("2026-11-26T10:00:00.000Z");

function row(overrides: Partial<{ id: string; name: string; multiplier: string }> = {}) {
    return {
        id: TYPE_ID,
        name: "Work",
        multiplier: { toString: () => overrides.multiplier ?? "1.00" },
        createdAt,
        ...(overrides.id ? { id: overrides.id } : {}),
        ...(overrides.name ? { name: overrides.name } : {}),
    };
}

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        getActiveList: vi.fn(),
        getById: vi.fn(),
        getActiveById: vi.fn(),
        findActiveByName: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        rename: vi.fn(),
        deactivate: vi.fn(),
    };
    const service = new TimeTypeService(repository as unknown as TimeTypeRepository);

    return { repository, service };
}

describe("TimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("returns active types with numeric multipliers", async () => {
        const { repository, service } = makeService();
        repository.getActiveList.mockResolvedValue([row({ multiplier: "0.80" })]);

        const result = await service.getAll(COMPANY_ID);

        expect(repository.getActiveList).toHaveBeenCalledWith(COMPANY_ID);
        expect(result).toEqual([{ id: TYPE_ID, name: "Work", multiplier: 0.8, createdAt }]);
    });

    it("returns 404 for a missing or inactive type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: 404,
            message: TIME_TYPE_MESSAGES.NOT_FOUND,
        });
    });

    it("lets internal callers read an inactive version of the company", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue({ ...row(), isActive: false });

        const result = await service.getByIdIncludingInactive(COMPANY_ID, TYPE_ID);

        expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID);
        expect(result).toMatchObject({ id: TYPE_ID, isActive: false, multiplier: 1 });
    });

    it("returns 404 internally for a type of another company", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getByIdIncludingInactive(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: 404,
        });
    });

    it("creates a type when the name is free", async () => {
        const { repository, service } = makeService();
        repository.create.mockResolvedValue(row({ multiplier: "2.00" }));

        const result = await service.create(COMPANY_ID, { name: "Work", multiplier: 2 });

        expect(repository.findActiveByName).toHaveBeenCalledWith(COMPANY_ID, "Work", tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            { name: "Work", multiplier: 2 },
            tx,
        );
        expect(result.multiplier).toBe(2);
    });

    it("rejects creating a duplicate active name with 409", async () => {
        const { repository, service } = makeService();
        repository.findActiveByName.mockResolvedValue({ id: "other" });

        await expect(
            service.create(COMPANY_ID, { name: "Work", multiplier: 1 }),
        ).rejects.toMatchObject({ status: 409, message: TIME_TYPE_MESSAGES.NAME_TAKEN });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("renames in place and allows keeping its own name", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.findActiveByName.mockResolvedValue({ id: TYPE_ID });
        repository.rename.mockResolvedValue(row({ name: "work" }));

        const result = await service.rename(COMPANY_ID, TYPE_ID, { name: "work" });

        expect(repository.rename).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, "work", tx);
        expect(repository.create).not.toHaveBeenCalled();
        expect(result.name).toBe("work");
    });

    it("does not rename an inactive type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.rename(COMPANY_ID, TYPE_ID, { name: "New" })).rejects.toMatchObject({
            status: 404,
        });
        expect(repository.rename).not.toHaveBeenCalled();
    });

    it("versions the multiplier: deactivates the old row and creates a new one", async () => {
        const { repository, service } = makeService();
        const newId = "22222222-2222-4222-8222-222222222222";
        repository.getActiveById.mockResolvedValue(row());
        repository.create.mockResolvedValue(row({ id: newId, multiplier: "1.50" }));

        const result = await service.updateMultiplier(COMPANY_ID, TYPE_ID, { multiplier: 1.5 });

        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            { name: "Work", multiplier: 1.5 },
            tx,
        );
        expect(result).toMatchObject({ id: newId, multiplier: 1.5 });
    });

    it("uses the new name in the multiplier version when it is provided", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.create.mockResolvedValue(row({ name: "Regular Work" }));

        await service.updateMultiplier(COMPANY_ID, TYPE_ID, {
            multiplier: 1.2,
            name: "Regular Work",
        });

        expect(repository.findActiveByName).toHaveBeenCalledWith(COMPANY_ID, "Regular Work", tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            { name: "Regular Work", multiplier: 1.2 },
            tx,
        );
    });

    it("keeps the old version when the new name is taken", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());
        repository.findActiveByName.mockResolvedValue({ id: "other" });

        await expect(
            service.updateMultiplier(COMPANY_ID, TYPE_ID, { multiplier: 1.2, name: "Training" }),
        ).rejects.toMatchObject({ status: 409 });
        expect(repository.deactivate).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("soft-deletes an active type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());

        await service.delete(COMPANY_ID, TYPE_ID);

        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
    });

    it("returns 404 when deleting an already inactive type", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.delete(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: 404,
        });
        expect(repository.deactivate).not.toHaveBeenCalled();
    });
});
