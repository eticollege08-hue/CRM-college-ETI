import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { LEAVE_BALANCE_MESSAGES } from "../../src/modules/leave-balances/leave-balance.constants.js";
import { LeaveBalanceRepository } from "../../src/modules/leave-balances/leave-balance.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const KEY = {
    companyId: COMPANY_ID,
    employeeId: "employee-1",
    timeTypeId: "type-1",
    balanceId: "balance-1",
};
const TRANSACTION = {
    type: "ACCRUAL" as const,
    amount: "2.00",
    description: "Initial grant",
    idempotencyKey: "grant:employee-1:type-1",
};

function makeRepository() {
    const raw = {
        employee: { findMany: vi.fn(), findFirst: vi.fn() },
        timeType: { findMany: vi.fn() },
        employeeLeaveBalance: {
            createMany: vi.fn(),
            findMany: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            update: vi.fn(),
        },
        employeeLeaveTransaction: { create: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
        employeeLeaveRequest: {
            findMany: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        company: { findMany: vi.fn() },
    };
    const db = { ...raw, $transaction: vi.fn() };
    const repository = new LeaveBalanceRepository(db as unknown as PrismaClient);

    return { db, raw, repository, tx: raw as unknown as Prisma.TransactionClient };
}

function prismaError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("error", { code, clientVersion: "5" });
}

describe("LeaveBalanceRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("creates a balance per current employee and LEAVE type, anchored at the hire date", async () => {
        const { raw, repository, tx } = makeRepository();
        const hireDate = new Date("2026-12-01T00:00:00.000Z");
        raw.employee.findMany.mockResolvedValue([{ id: "employee-1", hireDate }]);
        raw.timeType.findMany.mockResolvedValue([{ id: "type-1" }, { id: "type-2" }]);

        await repository.createMissing(COMPANY_ID, tx, "employee-1");

        expect(raw.employee.findMany.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            deletedAt: null,
            id: "employee-1",
        });
        expect(raw.timeType.findMany.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            type: "LEAVE",
        });
        expect(raw.employeeLeaveBalance.createMany).toHaveBeenCalledWith({
            data: [
                {
                    companyId: COMPANY_ID,
                    employeeId: "employee-1",
                    timeTypeId: "type-1",
                    accrualAnchor: hireDate,
                },
                {
                    companyId: COMPANY_ID,
                    employeeId: "employee-1",
                    timeTypeId: "type-2",
                    accrualAnchor: hireDate,
                },
            ],
            skipDuplicates: true,
        });
    });

    it("skips the insert when there is nothing to pair", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.employee.findMany.mockResolvedValue([]);
        raw.timeType.findMany.mockResolvedValue([{ id: "type-1" }]);

        await repository.createMissing(COMPANY_ID, tx);

        expect(raw.employeeLeaveBalance.createMany).not.toHaveBeenCalled();
    });

    it("applies a grant only while none is recorded and writes its transaction", async () => {
        const { raw, repository, tx } = makeRepository();

        await expect(repository.applyGrant(KEY, TRANSACTION, tx)).resolves.toBe(true);

        expect(raw.employeeLeaveBalance.updateMany.mock.calls[0]?.[0]).toMatchObject({
            where: { id: "balance-1", companyId: COMPANY_ID, grantedAt: null },
            data: { balance: { increment: "2.00" } },
        });
        expect(raw.employeeLeaveTransaction.create).toHaveBeenCalledWith({
            data: {
                companyId: COMPANY_ID,
                employeeId: "employee-1",
                timeTypeId: "type-1",
                ...TRANSACTION,
            },
        });
    });

    it("writes nothing when the grant was already applied", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.employeeLeaveBalance.updateMany.mockResolvedValue({ count: 0 });

        await expect(repository.applyGrant(KEY, TRANSACTION, tx)).resolves.toBe(false);
        expect(raw.employeeLeaveTransaction.create).not.toHaveBeenCalled();
    });

    it("moves the period counter only from the expected value", async () => {
        const { raw, repository, tx } = makeRepository();

        await expect(
            repository.applyAccrual(KEY, 1, 3, "4.00", [TRANSACTION, TRANSACTION], tx),
        ).resolves.toBe(true);

        expect(raw.employeeLeaveBalance.updateMany).toHaveBeenCalledWith({
            where: { id: "balance-1", companyId: COMPANY_ID, accruedPeriods: 1 },
            data: { accruedPeriods: 3, balance: { increment: "4.00" } },
        });
        expect(raw.employeeLeaveTransaction.createMany.mock.calls[0]?.[0].data).toHaveLength(2);

        raw.employeeLeaveBalance.updateMany.mockResolvedValue({ count: 0 });
        await expect(repository.applyAccrual(KEY, 1, 3, "4.00", [], tx)).resolves.toBe(false);
        expect(raw.employeeLeaveTransaction.createMany).toHaveBeenCalledTimes(1);
    });

    it("moves a request on only from the day it was used through", async () => {
        const { raw, repository, tx } = makeRepository();
        const usedThrough = new Date("2026-12-14T00:00:00.000Z");
        const usage = {
            ...TRANSACTION,
            type: "USAGE" as const,
            amount: "-1.00",
            leaveRequestId: "r-1",
        };

        await expect(
            repository.applyUsage(
                KEY,
                { id: "r-1", usedThrough },
                { usedThrough: new Date("2026-12-15T00:00:00.000Z"), usedDays: 2, completed: true },
                [usage],
                tx,
            ),
        ).resolves.toBe(true);

        expect(raw.employeeLeaveRequest.updateMany).toHaveBeenCalledWith({
            where: { id: "r-1", companyId: COMPANY_ID, status: "APPROVED", usedThrough },
            data: {
                usedThrough: new Date("2026-12-15T00:00:00.000Z"),
                usedDays: 2,
                status: "COMPLETED",
            },
        });
        expect(raw.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: "balance-1", companyId: COMPANY_ID },
            data: { balance: { decrement: 1 } },
        });
        expect(raw.employeeLeaveTransaction.createMany.mock.calls[0]?.[0].data[0]).toMatchObject({
            leaveRequestId: "r-1",
            employeeId: "employee-1",
        });

        raw.employeeLeaveRequest.updateMany.mockResolvedValue({ count: 0 });
        await expect(
            repository.applyUsage(
                KEY,
                { id: "r-1", usedThrough },
                { usedThrough, usedDays: 1, completed: false },
                [usage],
                tx,
            ),
        ).resolves.toBe(false);
        expect(raw.employeeLeaveBalance.update).toHaveBeenCalledTimes(1);
    });

    it("reads transactions of the company only", async () => {
        const { raw, repository } = makeRepository();

        await repository.getTransactions(
            COMPANY_ID,
            { employeeId: "employee-1" },
            { skip: 0, take: 26 },
        );

        expect(raw.employeeLeaveTransaction.findMany.mock.calls[0]?.[0]).toMatchObject({
            where: { companyId: COMPANY_ID, employeeId: "employee-1" },
            skip: 0,
            take: 26,
        });
    });

    describe("transaction", () => {
        it.each(["P2034", "P2002"])(
            "runs Serializable and retries %s up to three attempts",
            async (code) => {
                const { db, repository } = makeRepository();
                db.$transaction.mockRejectedValue(prismaError(code));

                await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: LEAVE_BALANCE_MESSAGES.TRANSACTION_CONFLICT,
                });
                expect(db.$transaction).toHaveBeenCalledTimes(3);
                expect(db.$transaction.mock.calls[0]?.[1]).toEqual({
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            },
        );

        it("passes other errors through", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(prismaError("P2003"));

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({ code: "P2003" });
            expect(db.$transaction).toHaveBeenCalledTimes(1);
        });
    });
});
