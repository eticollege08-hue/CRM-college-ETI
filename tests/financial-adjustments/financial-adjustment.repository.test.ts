import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { FINANCIAL_ADJUSTMENT_MESSAGES } from "../../src/modules/financial-adjustments/financial-adjustment.constants.js";
import { FinancialAdjustmentRepository } from "../../src/modules/financial-adjustments/financial-adjustment.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";

function makeRepository() {
    const client = {
        employeeFinancialAdjustment: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({}),
            updateMany: vi.fn(),
        },
        employee: { findFirst: vi.fn() },
        $transaction: vi.fn(),
    };
    const repository = new FinancialAdjustmentRepository(client as unknown as PrismaClient);
    const tx = client as unknown as Prisma.TransactionClient;

    return { client, tx, repository };
}

describe("FinancialAdjustmentRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists only active records of the company with filters", async () => {
        const { client, repository } = makeRepository();

        await repository.getActiveList(COMPANY_ID, { employeeId: EMPLOYEE_ID, type: "DEDUCTION" });

        expect(client.employeeFinancialAdjustment.findMany).toHaveBeenCalledWith(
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
        const { client, repository } = makeRepository();

        await repository.getActiveById(COMPANY_ID, ID);

        expect(client.employeeFinancialAdjustment.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: ID, companyId: COMPANY_ID, isActive: true } }),
        );
    });

    it("reads the employee within the company, dismissed ones included", async () => {
        const { client, tx, repository } = makeRepository();
        client.employee.findFirst.mockResolvedValue(null);

        await expect(repository.getEmployee(COMPANY_ID, EMPLOYEE_ID, tx)).resolves.toBeNull();
        expect(client.employee.findFirst).toHaveBeenCalledWith({
            where: { id: EMPLOYEE_ID, companyId: COMPANY_ID },
            select: { id: true, deletedAt: true },
        });
    });

    it("writes companyId from the caller and the effective moment on create", async () => {
        const { client, tx, repository } = makeRepository();
        const data = {
            employeeId: EMPLOYEE_ID,
            type: "BONUS" as const,
            amount: 10,
            currency: "USD" as const,
            reason: "Help",
            effectiveAt: new Date("2026-11-20T00:00:00.000Z"),
        };

        await repository.create(COMPANY_ID, data, tx);

        expect(client.employeeFinancialAdjustment.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: { ...data, companyId: COMPANY_ID } }),
        );
    });

    it("soft-deletes only an active record of the company", async () => {
        const { client, tx, repository } = makeRepository();
        client.employeeFinancialAdjustment.updateMany
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 0 });

        await expect(repository.deactivate(COMPANY_ID, ID, tx)).resolves.toBe(true);
        await expect(repository.deactivate(COMPANY_ID, ID, tx)).resolves.toBe(false);
        expect(client.employeeFinancialAdjustment.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, isActive: true },
            data: { isActive: false },
        });
    });

    it("runs Serializable and retries P2034 up to three times", async () => {
        const { client, repository } = makeRepository();
        client.$transaction.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("conflict", {
                code: "P2034",
                clientVersion: "5",
            }),
        );

        await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: FINANCIAL_ADJUSTMENT_MESSAGES.TRANSACTION_CONFLICT,
        });
        expect(client.$transaction).toHaveBeenCalledTimes(3);
        expect(client.$transaction.mock.calls[0][1]).toEqual({
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
    });
});
