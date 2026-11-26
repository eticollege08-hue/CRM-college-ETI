import { afterEach, describe, expect, it, vi } from "vitest";

import prisma from "../../src/config/prisma.config.js";
import { DEFAULT_TIME_TYPES, seedTimeTypes } from "../../src/scripts/time-types-seed.script.js";

vi.mock("#config/prisma.config.js", () => ({
    default: {
        $disconnect: vi.fn(),
        company: { findMany: vi.fn() },
        employeeTimeType: { findMany: vi.fn(), createMany: vi.fn() },
    },
}));

describe("seedTimeTypes", () => {
    afterEach(() => {
        vi.mocked(prisma.company.findMany).mockReset();
        vi.mocked(prisma.employeeTimeType.findMany).mockReset();
        vi.mocked(prisma.employeeTimeType.createMany).mockReset();
    });

    it("creates all default time types for a company without types", async () => {
        vi.mocked(prisma.company.findMany).mockResolvedValue([{ id: "company-1" }] as never);
        vi.mocked(prisma.employeeTimeType.findMany).mockResolvedValue([]);

        await seedTimeTypes();

        expect(prisma.company.findMany).toHaveBeenCalledWith({
            where: { deletedAt: null },
            select: { id: true },
        });
        expect(prisma.employeeTimeType.createMany).toHaveBeenCalledWith({
            data: DEFAULT_TIME_TYPES.map((type) => ({
                ...type,
                companyId: "company-1",
                activeName: type.name.toLowerCase(),
            })),
            skipDuplicates: true,
        });
    });

    it("skips names the company already has, including inactive ones", async () => {
        vi.mocked(prisma.company.findMany).mockResolvedValue([{ id: "company-1" }] as never);
        vi.mocked(prisma.employeeTimeType.findMany).mockResolvedValue([
            { name: "work" },
            { name: "Training" },
        ] as never);

        await seedTimeTypes();

        const call = vi.mocked(prisma.employeeTimeType.createMany).mock.calls[0]?.[0];
        const names = Array.isArray(call?.data) ? call.data.map((type) => type.name) : [];
        expect(names).toHaveLength(DEFAULT_TIME_TYPES.length - 2);
        expect(names).not.toContain("Work");
        expect(names).not.toContain("Training");
    });

    it("does not write when every default type already exists", async () => {
        vi.mocked(prisma.company.findMany).mockResolvedValue([{ id: "company-1" }] as never);
        vi.mocked(prisma.employeeTimeType.findMany).mockResolvedValue(
            DEFAULT_TIME_TYPES.map((type) => ({ name: type.name })) as never,
        );

        await seedTimeTypes();

        expect(prisma.employeeTimeType.createMany).not.toHaveBeenCalled();
    });

    it("keeps unique names with configured multipliers", () => {
        const names = DEFAULT_TIME_TYPES.map((type) => type.name);

        expect(new Set(names).size).toBe(names.length);
        expect(DEFAULT_TIME_TYPES).toHaveLength(12);
        expect(DEFAULT_TIME_TYPES.find((type) => type.name === "Paid Day Off")?.multiplier).toBe(
            0.8,
        );
    });
});
