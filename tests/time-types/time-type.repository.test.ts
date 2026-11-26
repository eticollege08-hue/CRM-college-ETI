import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";

function makeRepository() {
    const model = { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() };
    const tx = { employeeTimeType: model } as unknown as Prisma.TransactionClient;
    const db = { employeeTimeType: model, $transaction: vi.fn() };
    const repository = new TimeTypeRepository(db as unknown as PrismaClient);

    return { db, model, repository, tx };
}

function prismaError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("error", { code, clientVersion: "5" });
}

describe("TimeTypeRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("stores the lower-cased active name on create and rename", async () => {
        const { model, repository, tx } = makeRepository();

        await repository.create(COMPANY_ID, { name: "Paid Day Off", multiplier: 0.8 }, tx);
        await repository.rename(COMPANY_ID, TYPE_ID, "Day Off", tx);

        expect(model.create.mock.calls[0]?.[0].data).toEqual({
            name: "Paid Day Off",
            multiplier: 0.8,
            companyId: COMPANY_ID,
            activeName: "paid day off",
        });
        expect(model.update.mock.calls[0]?.[0].data).toEqual({
            name: "Day Off",
            activeName: "day off",
        });
    });

    it("releases the active name on deactivate so old versions keep their name", async () => {
        const { model, repository, tx } = makeRepository();

        await repository.deactivate(COMPANY_ID, TYPE_ID, tx);

        expect(model.update).toHaveBeenCalledWith({
            where: { id: TYPE_ID, companyId: COMPANY_ID },
            data: { isActive: false, activeName: null },
        });
    });

    it("looks up active names through the unique key", async () => {
        const { model, repository, tx } = makeRepository();

        await repository.findActiveByName(COMPANY_ID, "WORK", tx);

        expect(model.findFirst).toHaveBeenCalledWith({
            where: { companyId: COMPANY_ID, activeName: "work" },
            select: { id: true },
        });
    });

    it("turns a unique violation into a name conflict", async () => {
        const { db, repository } = makeRepository();
        db.$transaction.mockRejectedValue(prismaError("P2002"));

        await expect(repository.transaction(async () => null)).rejects.toMatchObject({
            status: 409,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
    });

    it("retries serialization failures and gives up after three attempts", async () => {
        const { db, repository } = makeRepository();
        db.$transaction.mockRejectedValue(prismaError("P2034"));

        await expect(repository.transaction(async () => null)).rejects.toMatchObject({
            status: 409,
            message: TIME_TYPE_MESSAGES.TRANSACTION_CONFLICT,
        });
        expect(db.$transaction).toHaveBeenCalledTimes(3);
    });
});
