import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "type-1";

function makeRepository() {
    const timeType = { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() };
    const leavePolicy = { update: vi.fn() };
    const repository = new TimeTypeRepository({ timeType, leavePolicy } as unknown as PrismaClient);

    return { timeType, leavePolicy, repository };
}

describe("TimeTypeRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("reads only the caller's company", async () => {
        const { timeType, repository } = makeRepository();

        await repository.getList(COMPANY_ID);
        await repository.getById(COMPANY_ID, TYPE_ID);
        await repository.findByName(COMPANY_ID, "Overtime Work");

        expect(timeType.findMany.mock.calls[0]?.[0].where).toEqual({ companyId: COMPANY_ID });
        expect(timeType.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: TYPE_ID,
            companyId: COMPANY_ID,
        });
        expect(timeType.findFirst.mock.calls[1]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            nameKey: "overtime work",
        });
    });

    it("updates the name key with the name and the policy with the default multiplier", async () => {
        const { timeType, repository } = makeRepository();

        await repository.update(COMPANY_ID, TYPE_ID, {
            name: "Over Time",
            isActive: false,
            defaultMultiplier: 1.5,
        });

        expect(timeType.update.mock.calls[0]?.[0]).toMatchObject({
            where: { id: TYPE_ID, companyId: COMPANY_ID },
            data: {
                name: "Over Time",
                nameKey: "over time",
                isActive: false,
                workPolicy: { update: { defaultMultiplier: 1.5 } },
            },
        });
    });

    it("leaves name key and policy alone when they are not changed", async () => {
        const { timeType, repository } = makeRepository();

        await repository.update(COMPANY_ID, TYPE_ID, { isActive: true });

        expect(timeType.update.mock.calls[0]?.[0].data).toEqual({ isActive: true });
    });

    it("maps a concurrent duplicate name to 409", async () => {
        const { timeType, repository } = makeRepository();
        timeType.update.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" }),
        );

        await expect(
            repository.update(COMPANY_ID, TYPE_ID, { name: "Work" }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
    });

    it("updates the leave policy of the company's type and returns the type", async () => {
        const { timeType, leavePolicy, repository } = makeRepository();
        timeType.findFirst.mockResolvedValue({ id: TYPE_ID });
        const tx = { timeType, leavePolicy } as unknown as Prisma.TransactionClient;

        await expect(
            repository.updateLeavePolicy(COMPANY_ID, TYPE_ID, { hasBalance: false }, tx),
        ).resolves.toEqual({ id: TYPE_ID });

        expect(leavePolicy.update).toHaveBeenCalledWith({
            where: { timeTypeId: TYPE_ID, companyId: COMPANY_ID },
            data: { hasBalance: false },
        });
        expect(timeType.findFirst.mock.calls[0]?.[0].where).toEqual({
            id: TYPE_ID,
            companyId: COMPANY_ID,
        });
    });
});
