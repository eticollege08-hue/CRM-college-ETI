import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeService } from "../../src/modules/time-types/time-type.service.js";

import type { TimeTypeCategory } from "@prisma/client";
import type { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const createdAt = new Date("2026-11-26T10:00:00.000Z");
const updatedAt = new Date("2026-12-05T10:00:00.000Z");

function row(
    overrides: Partial<{
        type: TimeTypeCategory;
        name: string;
        isActive: boolean;
        defaultMultiplier: string | null;
    }> = {},
) {
    const defaultMultiplier =
        overrides.defaultMultiplier === undefined ? "1.00" : overrides.defaultMultiplier;

    return {
        id: TYPE_ID,
        type: overrides.type ?? "WORK",
        name: overrides.name ?? "Work",
        codeName: "work",
        isActive: overrides.isActive ?? true,
        createdAt,
        updatedAt,
        workPolicy:
            defaultMultiplier === null
                ? null
                : { defaultMultiplier: { toString: () => defaultMultiplier } },
    };
}

function makeService() {
    const repository = {
        getList: vi.fn(),
        getById: vi.fn(),
        findByName: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
    };
    const service = new TimeTypeService(repository as unknown as TimeTypeRepository);

    return { repository, service };
}

describe("TimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("returns WORK and LEAVE types, with a default multiplier only for WORK", async () => {
        const { repository, service } = makeService();
        repository.getList.mockResolvedValue([
            row({ defaultMultiplier: "2.00" }),
            row({ type: "LEAVE", name: "Unpaid Leave", isActive: false, defaultMultiplier: null }),
        ]);

        await expect(service.getAll(COMPANY_ID)).resolves.toEqual([
            {
                id: TYPE_ID,
                type: "WORK",
                name: "Work",
                codeName: "work",
                isActive: true,
                defaultMultiplier: 2,
                createdAt,
                updatedAt,
            },
            expect.objectContaining({ type: "LEAVE", isActive: false, defaultMultiplier: null }),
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
        await expect(
            service.update(COMPANY_ID, TYPE_ID, { isActive: false }),
        ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("switches a type off in place, keeping it readable", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row({ isActive: false }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { isActive: false }),
        ).resolves.toMatchObject({ id: TYPE_ID, isActive: false });
        expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, { isActive: false });
    });

    it("renames a type when no other type of the company has the name", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.findByName.mockResolvedValue({ id: TYPE_ID });
        repository.update.mockResolvedValue(row({ name: "work" }));

        await service.update(COMPANY_ID, TYPE_ID, { name: "work" });

        expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, { name: "work" });
    });

    it("returns 409 when another type of the company already has the name", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.findByName.mockResolvedValue({ id: "other" });

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { name: "Training" }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("changes the default multiplier of a WORK type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row({ defaultMultiplier: "1.50" }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { defaultMultiplier: 1.5 }),
        ).resolves.toMatchObject({ defaultMultiplier: 1.5 });
    });

    it("refuses a default multiplier for a LEAVE type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row({ type: "LEAVE", defaultMultiplier: null }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { defaultMultiplier: 1 }),
        ).rejects.toMatchObject({
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            message: TIME_TYPE_MESSAGES.NOT_WORK_TYPE,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });
});
