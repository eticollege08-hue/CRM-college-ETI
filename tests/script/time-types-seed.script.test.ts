import { afterEach, describe, expect, it, vi } from "vitest";

import prisma from "../../src/config/prisma.config.js";
import {
    provisionTimeTypes,
    seedTimeTypes,
    SYSTEM_TIME_TYPES,
} from "../../src/scripts/time-types-seed.script.js";

vi.mock("#config/prisma.config.js", () => ({
    default: {
        $disconnect: vi.fn(),
        company: { findMany: vi.fn() },
        timeType: { createMany: vi.fn(), findMany: vi.fn() },
        workTimePolicy: { createMany: vi.fn() },
        leavePolicy: { createMany: vi.fn() },
    },
}));

const COMPANY_ID = "company-1";

describe("time types seed", () => {
    afterEach(() => {
        vi.mocked(prisma.company.findMany).mockReset();
        vi.mocked(prisma.timeType.createMany).mockReset();
        vi.mocked(prisma.timeType.findMany).mockReset();
        vi.mocked(prisma.workTimePolicy.createMany).mockReset();
        vi.mocked(prisma.leavePolicy.createMany).mockReset();
    });

    it("creates every system type and skips ones the company already has", async () => {
        vi.mocked(prisma.timeType.findMany).mockResolvedValue([]);

        await provisionTimeTypes(COMPANY_ID);

        expect(prisma.timeType.createMany).toHaveBeenCalledWith({
            data: SYSTEM_TIME_TYPES.map(({ codeName, type, name }) => ({
                companyId: COMPANY_ID,
                codeName,
                type,
                name,
                nameKey: name.toLowerCase(),
            })),
            skipDuplicates: true,
        });
        expect(prisma.workTimePolicy.createMany).not.toHaveBeenCalled();
        expect(prisma.leavePolicy.createMany).not.toHaveBeenCalled();
    });

    it("adds default policies only to system types that have none", async () => {
        vi.mocked(prisma.timeType.findMany).mockResolvedValue([
            { id: "type-overtime", codeName: "overtime_work", type: "WORK" },
            { id: "type-pto", codeName: "paid_time_off", type: "LEAVE" },
        ] as never);

        await provisionTimeTypes(COMPANY_ID);

        expect(vi.mocked(prisma.timeType.findMany).mock.calls[0]?.[0]?.where).toMatchObject({
            companyId: COMPANY_ID,
            OR: [
                { type: "WORK", workPolicy: null },
                { type: "LEAVE", leavePolicy: null },
            ],
        });
        expect(prisma.workTimePolicy.createMany).toHaveBeenCalledWith({
            data: [{ timeTypeId: "type-overtime", companyId: COMPANY_ID, defaultMultiplier: 2 }],
            skipDuplicates: true,
        });
        expect(prisma.leavePolicy.createMany).toHaveBeenCalledWith({
            data: [
                {
                    timeTypeId: "type-pto",
                    companyId: COMPANY_ID,
                    hasBalance: true,
                    initialGrant: 0,
                    accrualAmount: 0,
                    accrualInterval: null,
                    accrualUnit: null,
                    isPaid: true,
                    payMultiplier: 1,
                },
            ],
            skipDuplicates: true,
        });
    });

    it("gives no policy to a type whose category differs from the system one", async () => {
        vi.mocked(prisma.timeType.findMany).mockResolvedValue([
            { id: "odd", codeName: "paid_time_off", type: "WORK" },
        ] as never);

        await provisionTimeTypes(COMPANY_ID);

        expect(prisma.workTimePolicy.createMany).not.toHaveBeenCalled();
        expect(prisma.leavePolicy.createMany).not.toHaveBeenCalled();
    });

    it("provisions every company that is not deleted", async () => {
        vi.mocked(prisma.company.findMany).mockResolvedValue([
            { id: "company-1" },
            { id: "company-2" },
        ] as never);
        vi.mocked(prisma.timeType.findMany).mockResolvedValue([]);

        await seedTimeTypes();

        expect(vi.mocked(prisma.company.findMany).mock.calls[0]?.[0]?.where).toEqual({
            deletedAt: null,
        });
        expect(prisma.timeType.createMany).toHaveBeenCalledTimes(2);
    });

    it("defines unique codes, a multiplier for each WORK type and a valid policy for each LEAVE", () => {
        const codes = SYSTEM_TIME_TYPES.map((type) => type.codeName);

        expect(new Set(codes).size).toBe(codes.length);
        expect(codes.every((code) => /^[a-z0-9_]+$/.test(code))).toBe(true);
        // Holiday Work is gone: holiday hours are not a separate type.
        expect(SYSTEM_TIME_TYPES.filter((type) => type.type === "WORK")).toHaveLength(3);
        expect(codes).not.toContain("holiday_work");

        const leave = SYSTEM_TIME_TYPES.flatMap((type) =>
            type.type === "LEAVE" ? [type.leavePolicy] : [],
        );
        expect(leave).toHaveLength(7);
        // The same rules as the CHECK constraints of leave_policies.
        for (const policy of leave) {
            const accrues = policy.accrualAmount > 0;
            expect(accrues).toBe(policy.accrualInterval !== null && policy.accrualUnit !== null);
            if (!policy.hasBalance) expect(policy.initialGrant + policy.accrualAmount).toBe(0);
            expect(policy.isPaid).toBe(policy.payMultiplier > 0);
            // New companies start without grants or accrual and set their own.
            expect(policy.initialGrant + policy.accrualAmount).toBe(0);
        }
        // Yearly limits are the company's own choice, like grants and accrual.
        expect(leave.every((policy) => !("yearlyLimit" in policy))).toBe(true);
    });
});
