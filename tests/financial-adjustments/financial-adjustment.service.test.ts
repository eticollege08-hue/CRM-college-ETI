import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { FINANCIAL_ADJUSTMENT_MESSAGES } from "../../src/modules/financial-adjustments/financial-adjustment.constants.js";
import { FinancialAdjustmentService } from "../../src/modules/financial-adjustments/financial-adjustment.service.js";

import type { Prisma } from "@prisma/client";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { FinancialAdjustmentRepository } from "../../src/modules/financial-adjustments/financial-adjustment.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const PAYROLL_ID = "33333333-3333-4333-8333-333333333333";
const createdAt = new Date("2026-11-27T10:00:00.000Z");
const tx = {} as Prisma.TransactionClient;

function row(payrollId: string | null = null) {
    return {
        id: ID,
        employeeId: EMPLOYEE_ID,
        type: "BONUS" as const,
        amount: { toString: () => "1500.50" },
        currency: "UAH" as const,
        reason: "Release",
        description: null,
        createdAt,
        payrollEntryAdjustments: payrollId ? [{ payrollEntry: { payrollId } }] : [],
    };
}

function serialized(payrollId: string | null = null) {
    const { id, employeeId, type, currency, reason, description } = row(payrollId);
    return {
        id,
        employeeId,
        type,
        currency,
        reason,
        description,
        createdAt,
        amount: 1500.5,
        payrollId,
    };
}

const input = {
    employeeId: EMPLOYEE_ID,
    type: "BONUS" as const,
    amount: 1500.5,
    currency: "UAH" as const,
    reason: "Release",
};

const created = { id: ID, employeeId: EMPLOYEE_ID, currency: "UAH" as const, createdAt };

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        getActiveList: vi.fn(),
        getActiveById: vi.fn(),
        employeeExists: vi.fn().mockResolvedValue(true),
        create: vi.fn().mockResolvedValue(created),
        deactivate: vi.fn(),
    };
    const payrollEntries = {
        linkAdjustment: vi.fn().mockResolvedValue(null),
        unlinkAdjustment: vi.fn(),
    };
    const service = new FinancialAdjustmentService(
        repository as unknown as FinancialAdjustmentRepository,
        payrollEntries as unknown as PayrollEntryService,
    );

    return { repository, payrollEntries, service };
}

describe("FinancialAdjustmentService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists active records of the company with numeric amounts and payrollId", async () => {
        const { repository, service } = makeService();
        repository.getActiveList.mockResolvedValue([row(PAYROLL_ID), row()]);

        const result = await service.getAll(COMPANY_ID, { employeeId: EMPLOYEE_ID });

        expect(repository.getActiveList).toHaveBeenCalledWith(COMPANY_ID, {
            employeeId: EMPLOYEE_ID,
        });
        expect(result).toEqual([serialized(PAYROLL_ID), serialized()]);
    });

    it("returns one active record", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());

        await expect(service.getById(COMPANY_ID, ID)).resolves.toEqual(serialized());
        expect(repository.getActiveById).toHaveBeenCalledWith(COMPANY_ID, ID);
    });

    it("returns 404 for a missing, foreign or deleted record", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: FINANCIAL_ADJUSTMENT_MESSAGES.NOT_FOUND,
        });
    });

    it("hands the new adjustment to payroll entries inside the same transaction", async () => {
        const { repository, payrollEntries, service } = makeService();
        payrollEntries.linkAdjustment.mockResolvedValue(PAYROLL_ID);
        repository.getActiveById.mockResolvedValue(row(PAYROLL_ID));

        await expect(service.create(COMPANY_ID, input)).resolves.toEqual(serialized(PAYROLL_ID));
        expect(repository.employeeExists).toHaveBeenCalledWith(COMPANY_ID, EMPLOYEE_ID, tx);
        expect(repository.create).toHaveBeenCalledWith(COMPANY_ID, input, tx);
        expect(payrollEntries.linkAdjustment).toHaveBeenCalledWith(COMPANY_ID, created, tx);
        expect(repository.getActiveById).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
    });

    it("returns payrollId null when no payroll covers its creation time", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(row());

        await expect(service.create(COMPANY_ID, input)).resolves.toEqual(serialized());
    });

    it("rejects creation for an employee outside the company", async () => {
        const { repository, service } = makeService();
        repository.employeeExists.mockResolvedValue(false);

        await expect(service.create(COMPANY_ID, input)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: FINANCIAL_ADJUSTMENT_MESSAGES.EMPLOYEE_NOT_FOUND,
        });
        expect(repository.create).not.toHaveBeenCalled();
    });

    it("soft-deletes an active record in a transaction", async () => {
        const { repository, payrollEntries, service } = makeService();
        repository.deactivate.mockResolvedValue(true);

        await expect(service.delete(COMPANY_ID, ID)).resolves.toBeUndefined();
        expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
        expect(payrollEntries.unlinkAdjustment).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
    });

    it("returns 404 when deleting a missing or already deleted record", async () => {
        const { repository, service } = makeService();
        repository.deactivate.mockResolvedValue(false);

        await expect(service.delete(COMPANY_ID, ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
    });
});
