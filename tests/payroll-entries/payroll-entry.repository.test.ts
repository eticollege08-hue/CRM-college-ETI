import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PayrollEntryRepository } from "../../src/modules/payroll-entries/payroll-entry.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const PAYROLL_ID = "payroll-1";
const ENTRY_ID = "entry-1";
const EMPLOYEE_ID = "employee-1";
const NOW = new Date("2026-11-29T12:00:00.000Z");

function makeRepository() {
    const client = {
        employeePayrollEntry: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            createMany: vi.fn(),
            update: vi.fn(),
            deleteMany: vi.fn(),
        },
        employeePayroll: { findFirst: vi.fn() },
        employee: { findMany: vi.fn().mockResolvedValue([]) },
        employeeTimeEntry: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
        },
        employeeFinancialAdjustment: { findMany: vi.fn().mockResolvedValue([]) },
        payrollEntryLine: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn(),
            create: vi.fn().mockResolvedValue({ id: "line-1" }),
        },
        payrollEntryLineTime: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
        employeePayment: { findFirst: vi.fn().mockResolvedValue(null) },
        payrollEntryAdjustment: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn(),
        },
    };
    const repository = new PayrollEntryRepository(client as unknown as PrismaClient);
    const tx = client as unknown as Prisma.TransactionClient;

    return { client, tx, repository };
}

describe("PayrollEntryRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists entries of an active payroll within the viewer scope", async () => {
        const { client, repository } = makeRepository();
        const scope = { id: EMPLOYEE_ID };

        await repository.listByPayroll(COMPANY_ID, PAYROLL_ID, scope);

        expect(client.employeePayrollEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    payrollId: PAYROLL_ID,
                    payroll: { isActive: true },
                    employee: scope,
                },
            }),
        );
    });

    it("reads one entry only from an active payroll of the company", async () => {
        const { client, repository } = makeRepository();

        await repository.getById(COMPANY_ID, ENTRY_ID);

        expect(client.employeePayrollEntry.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: ENTRY_ID, companyId: COMPANY_ID, payroll: { isActive: true } },
            }),
        );
    });

    it("finds the active payroll whose half-open period contains the moment", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.findActivePayrollAt(COMPANY_ID, NOW, tx);

        expect(client.employeePayroll.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    isActive: true,
                    periodStart: { lte: NOW },
                    periodEnd: { gt: NOW },
                },
            }),
        );
    });

    it("creates entries only for active employees and skips existing ones", async () => {
        const { client, tx, repository } = makeRepository();
        const rows = [
            {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                payrollId: PAYROLL_ID,
                currency: "UAH" as const,
                hourlyRate: 0,
                totalAmount: 0,
            },
        ];

        await repository.listPeriodEmployeeSalaries(COMPANY_ID, NOW, tx);
        await repository.createEntries(rows, tx);

        expect(client.employee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    OR: [{ deletedAt: null }, { deletedAt: { gt: NOW } }],
                },
            }),
        );
        expect(client.employeePayrollEntry.createMany).toHaveBeenCalledWith({
            data: rows,
            skipDuplicates: true,
        });
    });

    it("takes only APPROVED time of the period and only unlinked active adjustments", async () => {
        const { client, tx, repository } = makeRepository();
        const from = new Date("2026-11-01T00:00:00.000Z");
        const to = new Date("2026-12-01T00:00:00.000Z");

        await repository.listApprovedTime(COMPANY_ID, from, to, tx);
        await repository.listUnlinkedAdjustments(COMPANY_ID, from, to, tx);

        expect(client.employeeTimeEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    status: "APPROVED",
                    startedAt: { gte: from, lt: to },
                    payrollLine: null,
                },
            }),
        );
        expect(client.employeeFinancialAdjustment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    isActive: true,
                    effectiveAt: { gte: from, lt: to },
                    payrollEntryAdjustments: { none: {} },
                },
            }),
        );
    });

    it("counts only active linked adjustments towards the total", async () => {
        const { client, tx, repository } = makeRepository();
        client.payrollEntryLine.findMany.mockResolvedValue([{ amount: new Prisma.Decimal(5) }]);
        client.payrollEntryAdjustment.findMany.mockResolvedValue([
            { adjustment: { type: "BONUS", amount: new Prisma.Decimal(2) } },
        ]);

        const result = await repository.getTotalsInput(COMPANY_ID, ENTRY_ID, tx);

        expect(client.payrollEntryAdjustment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    payrollEntryId: ENTRY_ID,
                    adjustment: { isActive: true },
                },
            }),
        );
        expect(result).toEqual({
            lineAmounts: [new Prisma.Decimal(5)],
            adjustments: [{ type: "BONUS", amount: new Prisma.Decimal(2) }],
        });
    });

    it("selects open entries: current or future active payroll, no approved/paid payment", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.listOpenEntriesForEmployee(COMPANY_ID, EMPLOYEE_ID, NOW, tx);

        expect(client.employeePayrollEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    payroll: { isActive: true, status: "OPEN", periodEnd: { gt: NOW } },
                    payments: { none: { status: { in: ["APPROVED", "PAID"] } } },
                },
            }),
        );
    });

    it("detects hours, adjustments or payments that block a payroll delete", async () => {
        const { client, tx, repository } = makeRepository();
        client.employeePayrollEntry.findFirst.mockResolvedValue({ id: ENTRY_ID });

        await expect(repository.hasLinkedData(COMPANY_ID, PAYROLL_ID, tx)).resolves.toBe(true);
        expect(client.employeePayrollEntry.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollId: PAYROLL_ID,
                OR: [
                    { lines: { some: {} } },
                    { adjustments: { some: {} } },
                    { payments: { some: {} } },
                ],
            },
            select: { id: true },
        });
    });

    it("detects any non-rejected payment that blocks reopening", async () => {
        const { client, tx, repository } = makeRepository();

        await expect(repository.hasNonRejectedPayments(COMPANY_ID, PAYROLL_ID, tx)).resolves.toBe(
            false,
        );
        expect(client.employeePayment.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                status: { not: "REJECTED" },
                payrollEntry: { payrollId: PAYROLL_ID },
            },
            select: { id: true },
        });
    });

    it("detects PENDING time entries of the period", async () => {
        const { client, tx, repository } = makeRepository();
        const from = new Date("2026-11-01T00:00:00.000Z");
        const to = new Date("2026-12-01T00:00:00.000Z");
        client.employeeTimeEntry.findFirst.mockResolvedValue({ id: "t" });

        await expect(repository.hasPendingTime(COMPANY_ID, from, to, tx)).resolves.toBe(true);
        expect(client.employeeTimeEntry.findFirst).toHaveBeenCalledWith({
            where: { companyId: COMPANY_ID, status: "PENDING", startedAt: { gte: from, lt: to } },
            select: { id: true },
        });
    });

    it("reads entry totals with only their PAID payments", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.listEntryPaidAmounts(COMPANY_ID, PAYROLL_ID, tx);

        expect(client.employeePayrollEntry.findMany).toHaveBeenCalledWith({
            where: { companyId: COMPANY_ID, payrollId: PAYROLL_ID },
            select: {
                totalAmount: true,
                payments: { where: { status: "PAID" }, select: { amount: true } },
            },
        });
    });

    it("creates a line returning its id and links time entries by their id", async () => {
        const { client, tx, repository } = makeRepository();
        const link = {
            timeEntryId: "time-1",
            lineId: "line-1",
            companyId: COMPANY_ID,
            hours: new Prisma.Decimal("2.5"),
        };

        await expect(
            repository.createLine(
                {
                    companyId: COMPANY_ID,
                    payrollEntryId: ENTRY_ID,
                    timeTypeId: "type-1",
                    typeName: "Work",
                    hours: 1,
                    multiplier: 1,
                    hourlyRate: 1,
                    amount: 1,
                },
                tx,
            ),
        ).resolves.toEqual({ id: "line-1" });
        await repository.findTimeLink("time-1", tx);
        await repository.createTimeLink(link, tx);

        expect(client.payrollEntryLineTime.findUnique).toHaveBeenCalledWith({
            where: { timeEntryId: "time-1" },
            select: { lineId: true },
        });
        expect(client.payrollEntryLineTime.create).toHaveBeenCalledWith({ data: link });
    });

    it("deletes entries of the payroll only within the company", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.deleteEntries(COMPANY_ID, PAYROLL_ID, tx);

        expect(client.employeePayrollEntry.deleteMany).toHaveBeenCalledWith({
            where: { companyId: COMPANY_ID, payrollId: PAYROLL_ID },
        });
    });
});
