import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import {
    TimeTypeRepository,
    toNameKey,
} from "../../src/modules/time-types/time-type.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";

function makeRepository() {
    const model = {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
    };
    const repository = new TimeTypeRepository({
        employeeTimeType: model,
    } as unknown as PrismaClient);

    return { model, repository };
}

function prismaError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("error", { code, clientVersion: "5" });
}

describe("TimeTypeRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lower-cases names for the unique key", () => {
        expect(toNameKey("Paid Day Off")).toBe("paid day off");
    });

    it("stores the name key on create and rename, but not on a multiplier-only update", async () => {
        const { model, repository } = makeRepository();

        await repository.create(COMPANY_ID, { name: "Paid Day Off", multiplier: 0.8 });
        await repository.update(COMPANY_ID, TYPE_ID, { name: "Day Off" });
        await repository.update(COMPANY_ID, TYPE_ID, { multiplier: 2 });

        expect(model.create.mock.calls[0]?.[0].data).toEqual({
            name: "Paid Day Off",
            multiplier: 0.8,
            companyId: COMPANY_ID,
            nameKey: "paid day off",
        });
        expect(model.update.mock.calls[0]?.[0].data).toEqual({
            name: "Day Off",
            nameKey: "day off",
        });
        expect(model.update.mock.calls[1]?.[0].data).toEqual({ multiplier: 2 });
    });

    it("looks names up through the key and scopes everything to the company", async () => {
        const { model, repository } = makeRepository();

        await repository.findByName(COMPANY_ID, "Work");
        await repository.getById(COMPANY_ID, TYPE_ID);
        await repository.getList(COMPANY_ID);
        await repository.delete(COMPANY_ID, TYPE_ID);

        expect(model.findFirst.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            nameKey: "work",
        });
        expect(model.findFirst.mock.calls[1]?.[0].where).toEqual({
            id: TYPE_ID,
            companyId: COMPANY_ID,
        });
        expect(model.findMany.mock.calls[0]?.[0].where).toEqual({ companyId: COMPANY_ID });
        expect(model.delete).toHaveBeenCalledWith({
            where: { id: TYPE_ID, companyId: COMPANY_ID },
        });
    });

    it("turns a unique violation into a name conflict", async () => {
        const { model, repository } = makeRepository();
        model.create.mockRejectedValue(prismaError("P2002"));
        model.update.mockRejectedValue(prismaError("P2002"));

        await expect(
            repository.create(COMPANY_ID, { name: "A", multiplier: 1 }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
        await expect(repository.update(COMPANY_ID, TYPE_ID, { name: "A" })).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
        });
    });

    it("lets other database errors through", async () => {
        const { model, repository } = makeRepository();
        const error = prismaError("P2025");
        model.update.mockRejectedValue(error);

        await expect(repository.update(COMPANY_ID, TYPE_ID, { name: "A" })).rejects.toBe(error);
    });
});
