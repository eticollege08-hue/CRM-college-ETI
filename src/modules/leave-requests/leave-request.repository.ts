import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import {
    EVENT_TRANSACTION_MAX_WAIT_MS,
    EVENT_TRANSACTION_TIMEOUT_MS,
} from "#modules/events/event.constants.js";

import {
    LEAVE_REQUEST_MESSAGES,
    LEAVE_REQUEST_OVERLAP_CONSTRAINT,
    LEAVE_REQUEST_TRANSACTION_MAX_ATTEMPTS,
} from "./leave-request.constants.js";

import type { LeaveRequestStatus, PrismaClient } from "@prisma/client";

export const leaveRequestSelect = {
    id: true,
    employeeId: true,
    timeTypeId: true,
    startDate: true,
    endDate: true,
    days: true,
    usedDays: true,
    status: true,
    comment: true,
    reviewedById: true,
    reviewedAt: true,
    rejectionReason: true,
    cancelledAt: true,
    createdAt: true,
    updatedAt: true,
    balance: { select: { timeType: { select: { name: true, codeName: true } } } },
} satisfies Prisma.EmployeeLeaveRequestSelect;

export type LeaveRequestRow = Prisma.EmployeeLeaveRequestGetPayload<{
    select: typeof leaveRequestSelect;
}>;

// Statuses that hold their days: they block overlaps and, once approved, the balance.
export const ACTIVE_LEAVE_STATUSES: LeaveRequestStatus[] = ["PENDING", "APPROVED", "COMPLETED"];

// Prisma has no error code for exclusion constraints; the database message names the constraint.
export function isLeaveOverlapViolation(error: unknown) {
    return error instanceof Error && error.message.includes(LEAVE_REQUEST_OVERLAP_CONSTRAINT);
}

type Tx = Prisma.TransactionClient;

export class LeaveRequestRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < LEAVE_REQUEST_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                // Approval and cancellation write Google Calendar inside the transaction.
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                    timeout: EVENT_TRANSACTION_TIMEOUT_MS,
                    maxWait: EVENT_TRANSACTION_MAX_WAIT_MS,
                });
            } catch (error: unknown) {
                if (isLeaveOverlapViolation(error)) {
                    throw new ApiError(HttpStatus.CONFLICT, LEAVE_REQUEST_MESSAGES.OVERLAP);
                }
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (!isTransactionConflict(error) && error.code !== "P2002") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, LEAVE_REQUEST_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getActorEmployeeId(companyId: string, accountId: string) {
        const account = await this.db.userAccount.findFirst({
            where: { id: accountId, companyId },
            select: { employeeId: true },
        });

        return account?.employeeId ?? null;
    }

    // Active account of the employee: it owns their absence in the calendar.
    async getEmployeeAccountId(companyId: string, employeeId: string, tx: Tx) {
        const account = await tx.userAccount.findFirst({
            where: { companyId, employeeId, isActive: true },
            select: { id: true },
        });

        return account?.id ?? null;
    }

    async getEmployee(companyId: string, employeeId: string) {
        return await this.db.employee.findFirst({
            where: { id: employeeId, companyId },
            select: { id: true, companyId: true },
        });
    }

    async getLeaveType(companyId: string, timeTypeId: string, tx: Tx) {
        return await tx.timeType.findFirst({
            where: { id: timeTypeId, companyId },
            select: {
                name: true,
                type: true,
                isActive: true,
                leavePolicy: {
                    select: {
                        hasBalance: true,
                        allowNegativeBalance: true,
                        isPaid: true,
                        payMultiplier: true,
                        yearlyLimit: true,
                    },
                },
            },
        });
    }

    async getBalance(companyId: string, employeeId: string, timeTypeId: string, tx: Tx) {
        return await tx.employeeLeaveBalance.findFirst({
            where: { companyId, employeeId, timeTypeId },
            select: { balance: true },
        });
    }

    // Approved days not consumed yet; they are already promised out of the balance.
    async getReservedDays(
        companyId: string,
        employeeId: string,
        timeTypeId: string,
        exceptId: string | null,
        tx: Tx,
    ) {
        const approved = await tx.employeeLeaveRequest.findMany({
            where: {
                companyId,
                employeeId,
                timeTypeId,
                status: "APPROVED",
                ...(exceptId ? { id: { not: exceptId } } : {}),
            },
            select: { days: true, usedDays: true },
        });

        return approved.reduce((sum, request) => sum + request.days - request.usedDays, 0);
    }

    // Requests of one employee and type in the given statuses that share a day with [from, to].
    async getRequestsInRange(
        companyId: string,
        filter: { employeeId: string; timeTypeId: string },
        statuses: LeaveRequestStatus[],
        range: { from: Date; to: Date },
        exceptId: string | null,
        tx: Tx,
    ) {
        return await tx.employeeLeaveRequest.findMany({
            where: {
                companyId,
                ...filter,
                status: { in: statuses },
                startDate: { lte: range.to },
                endDate: { gte: range.from },
                ...(exceptId ? { id: { not: exceptId } } : {}),
            },
            select: { startDate: true, endDate: true },
        });
    }

    async hasOverlap(
        companyId: string,
        employeeId: string,
        range: { startDate: Date; endDate: Date },
        exceptId: string | null,
        tx: Tx,
    ) {
        const overlapping = await tx.employeeLeaveRequest.findFirst({
            where: {
                companyId,
                employeeId,
                status: { in: ACTIVE_LEAVE_STATUSES },
                startDate: { lte: range.endDate },
                endDate: { gte: range.startDate },
                ...(exceptId ? { id: { not: exceptId } } : {}),
            },
            select: { id: true },
        });

        return overlapping !== null;
    }

    // Days in [from, to] (inclusive) with logged, not rejected work.
    async getWorkDates(companyId: string, employeeId: string, from: Date, to: Date, tx: Tx) {
        const days = await tx.employeeWorkDay.findMany({
            where: {
                companyId,
                employeeId,
                status: { not: "REJECTED" },
                workDate: { gte: from, lte: to },
                entries: { some: {} },
            },
            select: { workDate: true },
        });

        return days.map(({ workDate }) => workDate);
    }

    async hasManager(companyId: string, employeeId: string, tx: Tx) {
        return (await tx.hierarchy.count({ where: { companyId, subordinateId: employeeId } })) > 0;
    }

    async create(
        companyId: string,
        data: {
            employeeId: string;
            timeTypeId: string;
            startDate: Date;
            endDate: Date;
            days: number;
            comment?: string;
        },
        tx: Tx,
    ) {
        return await tx.employeeLeaveRequest.create({
            data: { ...data, companyId },
            select: leaveRequestSelect,
        });
    }

    async getById(companyId: string, id: string, tx: Tx | PrismaClient = this.db) {
        return await tx.employeeLeaveRequest.findFirst({
            where: { id, companyId },
            select: leaveRequestSelect,
        });
    }

    // Conditional on the expected status, so concurrent reviews cannot both win.
    async transition(
        companyId: string,
        id: string,
        from: LeaveRequestStatus,
        data: Prisma.EmployeeLeaveRequestUncheckedUpdateManyInput,
        tx: Tx,
    ) {
        const { count } = await tx.employeeLeaveRequest.updateMany({
            where: { id, companyId, status: from },
            data,
        });

        return count === 1;
    }

    // Newest first by start date; one extra row tells whether there is a next page.
    async list(
        companyId: string,
        where: Prisma.EmployeeLeaveRequestWhereInput,
        page: { skip: number; take: number },
    ) {
        return await this.db.employeeLeaveRequest.findMany({
            where: { ...where, companyId },
            select: leaveRequestSelect,
            orderBy: [{ startDate: "desc" }, { id: "desc" }],
            skip: page.skip,
            take: page.take,
        });
    }
}

export const leaveRequestRepository = new LeaveRequestRepository();
