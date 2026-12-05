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
    },
}));

const COMPANY_ID = "company-1";

describe("time types seed", () => {
    afterEach(() => {
        vi.mocked(prisma.company.findMany).mockReset();
        vi.mocked(prisma.timeType.createMany).mockReset();
        vi.mocked(prisma.timeType.findMany).mockReset();
        vi.mocked(prisma.workTimePolicy.createMany).mockReset();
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
    });

    it("adds default policies only to system WORK types that have none", async () => {
        vi.mocked(prisma.timeType.findMany).mockResolvedValue([
            { id: "type-overtime", codeName: "overtime_work" },
        ] as never);

        await provisionTimeTypes(COMPANY_ID);

        expect(vi.mocked(prisma.timeType.findMany).mock.calls[0]?.[0]?.where).toMatchObject({
            companyId: COMPANY_ID,
            type: "WORK",
            workPolicy: null,
        });
        expect(prisma.workTimePolicy.createMany).toHaveBeenCalledWith({
            data: [{ timeTypeId: "type-overtime", companyId: COMPANY_ID, defaultMultiplier: 2 }],
            skipDuplicates: true,
        });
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

    it("defines unique code names, WORK multipliers and no LEAVE multipliers", () => {
        const codes = SYSTEM_TIME_TYPES.map((type) => type.codeName);

        expect(new Set(codes).size).toBe(codes.length);
        expect(codes.every((code) => /^[a-z0-9_]+$/.test(code))).toBe(true);
        for (const type of SYSTEM_TIME_TYPES) {
            expect(type.defaultMultiplier !== undefined).toBe(type.type === "WORK");
        }
        expect(SYSTEM_TIME_TYPES.filter((type) => type.type === "LEAVE")).toHaveLength(7);
    });
});
