import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_MESSAGES } from "../../src/modules/payrolls/payroll.constants.js";
import { PayrollRepository } from "../../src/modules/payrolls/payroll.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const NEW_ID = "22222222-2222-4222-8222-222222222222";
const day = (d: number) => new Date(Date.UTC(2026, 10, d));

function makeRepository() {
    const client = {
        employeePayroll: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        employeePayrollEntry: { findFirst: vi.fn(), updateMany: vi.fn() },
        payrollEntryTime: { findFirst: vi.fn().mockResolvedValue(null) },
        payrollEntryLeave: { findFirst: vi.fn().mockResolvedValue(null) },
        employeeFinancialAdjustment: { findFirst: vi.fn().mockResolvedValue(null) },
        $transaction: vi.fn(),
    };
    const repository = new PayrollRepository(client as unknown as PrismaClient);
    const tx = client as unknown as Prisma.TransactionClient;

    return { client, tx, repository };
}

describe("PayrollRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists active payrolls of the company, newest period first", async () => {
        const { client, repository } = makeRepository();

        await repository.getActiveList(COMPANY_ID);

        expect(client.employeePayroll.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { companyId: COMPANY_ID, isActive: true },
                orderBy: [{ periodStart: "desc" }, { id: "asc" }],
            }),
        );
    });

    it("checks overlap among active rows with half-open bounds, excluding the edited one", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.findActiveOverlap(
            COMPANY_ID,
            { periodStart: day(1), periodEnd: day(16) },
            ID,
            tx,
        );

        expect(client.employeePayroll.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                isActive: true,
                // Strict comparisons: a payroll ending on day 1 is adjacent, not overlapping.
                periodStart: { lt: day(16) },
                periodEnd: { gt: day(1) },
                id: { not: ID },
            },
            select: { id: true },
        });
    });

    it("deactivates only an active row and moves entries to the new version", async () => {
        const { client, tx, repository } = makeRepository();
        client.employeePayroll.updateMany.mockResolvedValueOnce({ count: 0 });

        await expect(repository.deactivate(COMPANY_ID, ID, tx)).resolves.toBe(false);
        await repository.moveEntries(COMPANY_ID, ID, NEW_ID, tx);

        expect(client.employeePayroll.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, isActive: true },
            data: { isActive: false },
        });
        expect(client.employeePayrollEntry.updateMany).toHaveBeenCalledWith({
            where: { companyId: COMPANY_ID, payrollId: ID },
            data: { payrollId: NEW_ID },
        });
    });

    it("creates payrolls in the caller's company", async () => {
        const { client, tx, repository } = makeRepository();
        const period = { periodStart: day(1), periodEnd: day(16), workingHours: 80 };

        await repository.create(COMPANY_ID, period, tx);

        expect(client.employeePayroll.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: { ...period, companyId: COMPANY_ID } }),
        );
    });

    it("maps an exclusion violation on insert to 409 overlap", async () => {
        const { client, repository } = makeRepository();
        client.employeePayroll.create.mockRejectedValue(
            new Error('violates exclusion constraint "employee_payroll_no_overlap"'),
        );

        await expect(
            repository.create(COMPANY_ID, {
                periodStart: day(1),
                periodEnd: day(16),
                workingHours: 80,
            }),
        ).rejects.toMatchObject({ status: HttpStatus.CONFLICT, message: PAYROLL_MESSAGES.OVERLAP });
    });

    it("transitions status only for an active payroll in the expected status", async () => {
        const { client, tx, repository } = makeRepository();
        client.employeePayroll.updateMany.mockResolvedValueOnce({ count: 0 });

        await expect(repository.transition(COMPANY_ID, ID, "OPEN", "CLOSED", tx)).resolves.toBe(
            false,
        );
        expect(client.employeePayroll.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, isActive: true, status: "OPEN" },
            data: { status: "CLOSED" },
        });
    });

    it("finds counted time, paid leave days and linked adjustments outside the new period", async () => {
        const { client, tx, repository } = makeRepository();
        const current = { periodStart: day(1), periodEnd: day(16) };
        const next = { periodStart: day(1), periodEnd: day(10) };
        const outside = [{ lt: day(1) }, { gte: day(10) }];

        await expect(
            repository.hasLinkedDataOutside(COMPANY_ID, ID, current, next, tx),
        ).resolves.toBe(false);

        expect(client.payrollEntryTime.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollEntry: { payrollId: ID },
                // UTC midnight is 02:00 in Kyiv, so the first whole work day starts a day later.
                timeEntry: { NOT: { workDate: { gte: day(2), lt: day(11) } } },
            },
            select: { timeEntryId: true },
        });
        expect(client.payrollEntryLeave.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollEntry: { payrollId: ID },
                NOT: { leaveDate: { gte: day(2), lt: day(11) } },
            },
            select: { leaveRequestId: true },
        });
        expect(client.employeeFinancialAdjustment.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollEntryAdjustments: { some: { payrollEntry: { payrollId: ID } } },
                OR: outside.map((effectiveAt) => ({ effectiveAt })),
            },
            select: { id: true },
        });
    });

    it.each(["employeeFinancialAdjustment", "payrollEntryLeave"] as const)(
        "reports linked data outside when %s finds a row",
        async (model) => {
            const { client, tx, repository } = makeRepository();
            client[model].findFirst.mockResolvedValue({ id: "row" });

            await expect(
                repository.hasLinkedDataOutside(
                    COMPANY_ID,
                    ID,
                    { periodStart: day(1), periodEnd: day(16) },
                    { periodStart: day(2), periodEnd: day(16) },
                    tx,
                ),
            ).resolves.toBe(true);
        },
    );

    it("finds the active payroll covering a moment and lists overlapping ones", async () => {
        const { client, tx, repository } = makeRepository();
        const at = day(5);

        await repository.findActiveAt(COMPANY_ID, at, tx);
        await repository.listActiveOverlapping(
            COMPANY_ID,
            { periodStart: day(1), periodEnd: day(16) },
            tx,
        );

        expect(client.employeePayroll.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    isActive: true,
                    periodStart: { lte: at },
                    periodEnd: { gt: at },
                },
            }),
        );
        expect(client.employeePayroll.findMany).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                isActive: true,
                periodStart: { lt: day(16) },
                periodEnd: { gt: day(1) },
            },
            select: { periodStart: true, periodEnd: true },
        });
    });

    describe("transaction", () => {
        it("maps the exclusion constraint violation to 409 overlap", async () => {
            const { client, repository } = makeRepository();
            client.$transaction.mockRejectedValue(
                new Error('violates exclusion constraint "employee_payroll_no_overlap"'),
            );

            await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_MESSAGES.OVERLAP,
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
                message: PAYROLL_MESSAGES.TRANSACTION_CONFLICT,
            });
            expect(client.$transaction).toHaveBeenCalledTimes(3);
            expect(client.$transaction.mock.calls[0][1]).toEqual({
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            });
        });
    });
});
