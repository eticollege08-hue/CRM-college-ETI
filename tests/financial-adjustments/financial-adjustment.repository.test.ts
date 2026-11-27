import { afterEach, describe, expect, it, vi } from "vitest";

import { FinancialAdjustmentRepository } from "../../src/modules/financial-adjustments/financial-adjustment.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";

function makeRepository() {
    const db = {
        employeeFinancialAdjustment: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({}),
            updateMany: vi.fn(),
        },
        employee: { findFirst: vi.fn() },
    };
    const repository = new FinancialAdjustmentRepository(db as unknown as PrismaClient);

    return { db, repository };
}

describe("FinancialAdjustmentRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists only active records of the company with filters", async () => {
        const { db, repository } = makeRepository();

        await repository.getActiveList(COMPANY_ID, { employeeId: EMPLOYEE_ID, type: "DEDUCTION" });

        expect(db.employeeFinancialAdjustment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    isActive: true,
                    employeeId: EMPLOYEE_ID,
                    type: "DEDUCTION",
                },
            }),
        );
    });

    it("reads one record by id, company and isActive", async () => {
        const { db, repository } = makeRepository();

        await repository.getActiveById(COMPANY_ID, ID);

        expect(db.employeeFinancialAdjustment.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: ID, companyId: COMPANY_ID, isActive: true } }),
        );
    });

    it("checks employee existence inside the company, ignoring dismissed ones", async () => {
        const { db, repository } = makeRepository();
        db.employee.findFirst.mockResolvedValue(null);

        await expect(repository.employeeExists(COMPANY_ID, EMPLOYEE_ID)).resolves.toBe(false);
        expect(db.employee.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: EMPLOYEE_ID, companyId: COMPANY_ID, deletedAt: null },
            }),
        );
    });

    it("writes companyId from the caller on create", async () => {
        const { db, repository } = makeRepository();
        const data = {
            employeeId: EMPLOYEE_ID,
            type: "BONUS" as const,
            amount: 10,
            currency: "USD" as const,
            reason: "Help",
        };

        await repository.create(COMPANY_ID, data);

        expect(db.employeeFinancialAdjustment.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: { ...data, companyId: COMPANY_ID } }),
        );
    });

    it("soft-deletes only an active record of the company", async () => {
        const { db, repository } = makeRepository();
        db.employeeFinancialAdjustment.updateMany.mockResolvedValueOnce({ count: 1 });
        db.employeeFinancialAdjustment.updateMany.mockResolvedValueOnce({ count: 0 });

        await expect(repository.deactivate(COMPANY_ID, ID)).resolves.toBe(true);
        await expect(repository.deactivate(COMPANY_ID, ID)).resolves.toBe(false);
        expect(db.employeeFinancialAdjustment.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, isActive: true },
            data: { isActive: false },
        });
    });
});
