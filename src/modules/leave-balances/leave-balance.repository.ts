import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import {
    LEAVE_BALANCE_MESSAGES,
    LEAVE_BALANCE_TRANSACTION_MAX_ATTEMPTS,
} from "./leave-balance.constants.js";

import type { PrismaClient } from "@prisma/client";

export const leaveBalanceSelect = {
    id: true,
    employeeId: true,
    timeTypeId: true,
    balance: true,
    accrualAnchor: true,
    accruedPeriods: true,
    grantedAt: true,
    updatedAt: true,
    employee: { select: { deletedAt: true } },
    timeType: {
        select: {
            name: true,
            codeName: true,
            isActive: true,
            leavePolicy: {
                select: {
                    hasBalance: true,
                    initialGrant: true,
                    accrualAmount: true,
                    accrualInterval: true,
                    accrualUnit: true,
                    allowNegativeBalance: true,
                },
            },
        },
    },
} satisfies Prisma.EmployeeLeaveBalanceSelect;

export type LeaveBalanceRow = Prisma.EmployeeLeaveBalanceGetPayload<{
    select: typeof leaveBalanceSelect;
}>;

export type LeaveTransactionData = {
    type: "ACCRUAL" | "USAGE";
    amount: string;
    description: string;
    idempotencyKey: string;
    leaveRequestId?: string;
};

const usableRequestSelect = {
    id: true,
    employeeId: true,
    timeTypeId: true,
    startDate: true,
    endDate: true,
    usedDays: true,
    usedThrough: true,
    balance: {
        select: {
            id: true,
            employee: { select: { deletedAt: true } },
            timeType: { select: { leavePolicy: { select: { hasBalance: true } } } },
        },
    },
} satisfies Prisma.EmployeeLeaveRequestSelect;

export type UsableLeaveRequest = Prisma.EmployeeLeaveRequestGetPayload<{
    select: typeof usableRequestSelect;
}>;

type BalanceKey = { companyId: string; employeeId: string; timeTypeId: string };

export class LeaveBalanceRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < LEAVE_BALANCE_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // A concurrent run that already created the balance or the transaction row: the
                // next attempt sees it and skips it.
                if (!isTransactionConflict(error) && error.code !== "P2002") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, LEAVE_BALANCE_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getCompanyIds() {
        const companies = await this.db.company.findMany({
            where: { deletedAt: null },
            select: { id: true },
            orderBy: { createdAt: "asc" },
        });

        return companies.map(({ id }) => id);
    }

    async getEmployee(companyId: string, employeeId: string) {
        return await this.db.employee.findFirst({
            where: { id: employeeId, companyId },
            select: { id: true, companyId: true },
        });
    }

    // Every current employee gets a balance for every LEAVE type of the company, anchored at the
    // hire date; existing balances are left as they are.
    async createMissing(companyId: string, tx: Prisma.TransactionClient, employeeId?: string) {
        const employees = await tx.employee.findMany({
            where: { companyId, deletedAt: null, ...(employeeId ? { id: employeeId } : {}) },
            select: { id: true, hireDate: true },
        });
        const types = await tx.timeType.findMany({
            where: { companyId, type: "LEAVE" },
            select: { id: true },
        });
        if (employees.length === 0 || types.length === 0) return;

        await tx.employeeLeaveBalance.createMany({
            data: employees.flatMap((employee) =>
                types.map((type) => ({
                    companyId,
                    employeeId: employee.id,
                    timeTypeId: type.id,
                    accrualAnchor: employee.hireDate,
                })),
            ),
            skipDuplicates: true,
        });
    }

    async getBalances(
        companyId: string,
        filter: { employeeId?: string; timeTypeId?: string },
        tx: Prisma.TransactionClient,
    ) {
        return await tx.employeeLeaveBalance.findMany({
            where: { companyId, ...filter },
            select: leaveBalanceSelect,
            orderBy: [{ timeType: { name: "asc" } }, { employeeId: "asc" }, { id: "asc" }],
        });
    }

    // Applied at most once: the balance is changed only while no grant is recorded on it.
    async applyGrant(
        key: BalanceKey & { balanceId: string },
        transaction: LeaveTransactionData,
        tx: Prisma.TransactionClient,
    ) {
        const { count } = await tx.employeeLeaveBalance.updateMany({
            where: { id: key.balanceId, companyId: key.companyId, grantedAt: null },
            data: { grantedAt: new Date(), balance: { increment: transaction.amount } },
        });
        if (count === 0) return false;

        await tx.employeeLeaveTransaction.create({ data: { ...this.toKey(key), ...transaction } });

        return true;
    }

    // Moves the period counter from `fromPeriods` only, so a concurrent run cannot accrue the
    // same periods twice; the transaction rows record each period.
    async applyAccrual(
        key: BalanceKey & { balanceId: string },
        fromPeriods: number,
        toPeriods: number,
        increment: string,
        transactions: LeaveTransactionData[],
        tx: Prisma.TransactionClient,
    ) {
        const { count } = await tx.employeeLeaveBalance.updateMany({
            where: { id: key.balanceId, companyId: key.companyId, accruedPeriods: fromPeriods },
            data: { accruedPeriods: toPeriods, balance: { increment } },
        });
        if (count === 0) return false;

        await tx.employeeLeaveTransaction.createMany({
            data: transactions.map((transaction) => ({ ...this.toKey(key), ...transaction })),
        });

        return true;
    }

    // Approved requests whose first day has come; they still have days to consume.
    async getUsableRequests(
        companyId: string,
        filter: { employeeId?: string; timeTypeId?: string },
        today: Date,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.employeeLeaveRequest.findMany({
            where: { companyId, ...filter, status: "APPROVED", startDate: { lte: today } },
            select: usableRequestSelect,
            orderBy: [{ startDate: "asc" }, { id: "asc" }],
        });
    }

    // Moves the request from the day it was consumed through, so a concurrent run cannot use the
    // same days twice; USAGE rows (types with a balance only) lower the balance by one day each.
    async applyUsage(
        key: BalanceKey & { balanceId: string },
        request: { id: string; usedThrough: Date | null },
        data: { usedThrough: Date | null; usedDays: number; completed: boolean },
        transactions: LeaveTransactionData[],
        tx: Prisma.TransactionClient,
    ) {
        const { count } = await tx.employeeLeaveRequest.updateMany({
            where: {
                id: request.id,
                companyId: key.companyId,
                status: "APPROVED",
                usedThrough: request.usedThrough,
            },
            data: {
                usedThrough: data.usedThrough,
                usedDays: data.usedDays,
                ...(data.completed ? { status: "COMPLETED" as const } : {}),
            },
        });
        if (count === 0) return false;
        if (transactions.length === 0) return true;

        await tx.employeeLeaveBalance.update({
            where: { id: key.balanceId, companyId: key.companyId },
            data: { balance: { decrement: transactions.length } },
        });
        await tx.employeeLeaveTransaction.createMany({
            data: transactions.map((transaction) => ({ ...this.toKey(key), ...transaction })),
        });

        return true;
    }

    // Existing balances that have not had a grant are marked as settled without one, so a grant
    // the policy introduces later reaches only balances opened after it.
    async closePendingGrants(companyId: string, timeTypeId: string, tx: Prisma.TransactionClient) {
        await tx.employeeLeaveBalance.updateMany({
            where: { companyId, timeTypeId, grantedAt: null },
            data: { grantedAt: new Date() },
        });
    }

    // Whether any accrual period (not the grant) was ever recorded for the balance, under any
    // anchor.
    async hasAccruals(
        companyId: string,
        employeeId: string,
        timeTypeId: string,
        tx: Prisma.TransactionClient,
    ) {
        const row = await tx.employeeLeaveTransaction.findFirst({
            where: {
                companyId,
                employeeId,
                timeTypeId,
                idempotencyKey: { startsWith: `accrual:${employeeId}:` },
            },
            select: { id: true },
        });

        return row !== null;
    }

    async rebase(companyId: string, balanceId: string, anchor: Date, tx: Prisma.TransactionClient) {
        await tx.employeeLeaveBalance.update({
            where: { id: balanceId, companyId },
            data: { accrualAnchor: anchor, accruedPeriods: 0 },
        });
    }

    // Newest first; one extra row tells whether there is a next page.
    async getTransactions(
        companyId: string,
        filter: { employeeId: string; timeTypeId?: string },
        page: { skip: number; take: number },
    ) {
        return await this.db.employeeLeaveTransaction.findMany({
            where: { companyId, ...filter },
            select: {
                id: true,
                employeeId: true,
                timeTypeId: true,
                type: true,
                amount: true,
                description: true,
                leaveRequestId: true,
                createdAt: true,
                balance: { select: { timeType: { select: { name: true, codeName: true } } } },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: page.skip,
            take: page.take,
        });
    }

    private toKey({ companyId, employeeId, timeTypeId }: BalanceKey) {
        return { companyId, employeeId, timeTypeId };
    }
}

export const leaveBalanceRepository = new LeaveBalanceRepository();
