import { afterEach, describe, expect, it, vi } from "vitest";

import { payrollSettingsUpdateSchema } from "../../src/modules/payroll-settings/payroll-settings.schema.js";
import { PayrollSettingsService } from "../../src/modules/payroll-settings/payroll-settings.service.js";

import type { Prisma } from "@prisma/client";
import type { PayrollSettingsRepository } from "../../src/modules/payroll-settings/payroll-settings.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const tx = {} as Prisma.TransactionClient;

function makeService() {
    const repository = {
        get: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(),
    };
    const service = new PayrollSettingsService(repository as unknown as PayrollSettingsRepository);

    return { repository, service };
}

describe("PayrollSettingsService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("defaults to monthly from the 1st for a company without settings", async () => {
        const { repository, service } = makeService();

        await expect(service.get(COMPANY_ID)).resolves.toEqual({ startDays: [1] });
        await expect(service.getStartDays(COMPANY_ID, tx)).resolves.toEqual([1]);
        expect(repository.get).toHaveBeenCalledWith(COMPANY_ID, tx);
    });

    it("returns the saved start days", async () => {
        const { repository, service } = makeService();
        repository.get.mockResolvedValue({ startDays: [1, 16], updatedAt: new Date() });

        await expect(service.get(COMPANY_ID)).resolves.toEqual({ startDays: [1, 16] });
    });

    it("saves the days sorted", async () => {
        const { repository, service } = makeService();
        repository.upsert.mockResolvedValue({ startDays: [1, 16], updatedAt: new Date() });

        await expect(service.update(COMPANY_ID, { startDays: [16, 1] })).resolves.toEqual({
            startDays: [1, 16],
        });
        expect(repository.upsert).toHaveBeenCalledWith(COMPANY_ID, [1, 16]);
    });
});

describe("payrollSettingsUpdateSchema", () => {
    it("accepts one to four distinct days between 1 and 31", () => {
        expect(payrollSettingsUpdateSchema.parse({ startDays: [25] })).toEqual({ startDays: [25] });
        expect(payrollSettingsUpdateSchema.safeParse({ startDays: [1, 8, 16, 24] }).success).toBe(
            true,
        );
    });

    it.each([
        ["no days", []],
        ["day 0", [0]],
        ["day 32", [32]],
        ["a fraction", [1.5]],
        ["a repeat", [1, 1]],
        ["five days", [1, 5, 10, 15, 20]],
    ])("rejects %s", (_name, startDays) => {
        expect(payrollSettingsUpdateSchema.safeParse({ startDays }).success).toBe(false);
    });

    it("rejects unknown fields", () => {
        expect(
            payrollSettingsUpdateSchema.safeParse({ startDays: [1], companyId: "x" }).success,
        ).toBe(false);
    });
});
