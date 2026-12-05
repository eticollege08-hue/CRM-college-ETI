import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    TIME_ENTRY_MESSAGES,
    TIME_ENTRY_OVERLAP_CONSTRAINT,
    TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS,
} from "./time-entry.constants.js";

import type { PrismaClient, TimeEntryStatus } from "@prisma/client";

const timeEntrySelect = {
    id: true,
    employeeId: true,
    typeId: true,
    projectId: true,
    startedAt: true,
    endedAt: true,
    status: true,
    rejectionReason: true,
    approvedAt: true,
    approvedById: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EmployeeTimeEntrySelect;

type Interval = { startedAt: Date; endedAt: Date };
type EntryLinks = {
    typeId?: string;
    projectId?: string;
};
type NewEntry = Interval & {
    employeeId: string;
    typeId: string;
    projectId: string;
};

// Prisma has no error code for exclusion constraints; the database message names the constraint.
export function isOverlapViolation(error: unknown) {
    return error instanceof Error && error.message.includes(TIME_ENTRY_OVERLAP_CONSTRAINT);
}

export class TimeEntryRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (isOverlapViolation(error)) {
                    throw new ApiError(HttpStatus.CONFLICT, TIME_ENTRY_MESSAGES.OVERLAP);
                }
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (error.code !== "P2034") throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, TIME_ENTRY_MESSAGES.TRANSACTION_CONFLICT);
    }

    // Pending, approved or completed leave covering any of the given days.
    async hasLeaveOn(
        companyId: string,
        employeeId: string,
        days: Date[],
        tx: Prisma.TransactionClient,
    ) {
        const leave = await tx.employeeLeaveRequest.findFirst({
            where: {
                companyId,
                employeeId,
                status: { in: ["PENDING", "APPROVED", "COMPLETED"] },
                OR: days.map((day) => ({ startDate: { lte: day }, endDate: { gte: day } })),
            },
            select: { id: true },
        });

        return leave !== null;
    }

    // Role of the account that belongs to an employee; decides who may review that employee's hours.
    async getEmployeeRole(companyId: string, employeeId: string) {
        const account = await this.db.userAccount.findFirst({
            where: { employeeId, companyId, isActive: true },
            select: { roleKey: true },
        });

        return account?.roleKey ?? null;
    }

    async getActorEmployeeId(companyId: string, userId: string) {
        const account = await this.db.userAccount.findFirst({
            where: { id: userId, companyId, isActive: true, employee: { deletedAt: null } },
            select: { employeeId: true },
        });

        return account?.employeeId ?? null;
    }

    async employeeExists(companyId: string, employeeId: string, tx: Prisma.TransactionClient) {
        const employee = await tx.employee.findFirst({
            where: { id: employeeId, companyId, deletedAt: null },
            select: { id: true },
        });

        return employee !== null;
    }

    // Hour types belong to projects: the type must be an active version in the entry's own
    // project, and its company type must not be switched off.
    async activeTypeExists(
        companyId: string,
        projectId: string,
        typeId: string,
        tx: Prisma.TransactionClient,
    ) {
        const type = await tx.projectTimeType.findFirst({
            where: {
                id: typeId,
                companyId,
                projectId,
                isActive: true,
                timeType: { isActive: true },
            },
            select: { id: true },
        });

        return type !== null;
    }

    // Hours can only be logged on an active project of the same company that is the employee's
    // own: they are a member of it or its owner.
    async activeProjectOfEmployeeExists(
        companyId: string,
        employeeId: string,
        projectId: string,
        tx: Prisma.TransactionClient,
    ) {
        const project = await tx.project.findFirst({
            where: {
                id: projectId,
                companyId,
                isActive: true,
                OR: [{ ownerId: employeeId }, { memberships: { some: { employeeId } } }],
            },
            select: { id: true },
        });

        return project !== null;
    }

    async getById(companyId: string, id: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.employeeTimeEntry.findFirst({
            where: { id, companyId },
            select: timeEntrySelect,
        });
    }

    // Half-open intervals: touching entries do not overlap.
    async findOverlap(
        companyId: string,
        employeeId: string,
        { startedAt, endedAt }: Interval,
        excludeId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.employeeTimeEntry.findFirst({
            where: {
                companyId,
                employeeId,
                startedAt: { lt: endedAt },
                endedAt: { gt: startedAt },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            select: { id: true },
        });
    }

    async listByStart(
        companyId: string,
        employeeId: string,
        from: Date,
        to: Date,
        skip: number,
        take: number,
    ) {
        return await this.db.employeeTimeEntry.findMany({
            where: { companyId, employeeId, startedAt: { gte: from, lte: to } },
            select: timeEntrySelect,
            orderBy: [{ startedAt: "asc" }, { id: "asc" }],
            skip,
            take,
        });
    }

    async create(companyId: string, data: NewEntry, tx: Prisma.TransactionClient) {
        return await tx.employeeTimeEntry.create({
            data: { ...data, companyId, status: "DRAFT" },
            select: timeEntrySelect,
        });
    }

    // Editing returns a rejected entry to DRAFT and drops its review metadata.
    async updateInterval(
        companyId: string,
        id: string,
        data: Interval & EntryLinks,
        tx: Prisma.TransactionClient,
    ) {
        const { count } = await tx.employeeTimeEntry.updateMany({
            where: { id, companyId, status: { in: ["DRAFT", "REJECTED"] } },
            data: {
                ...data,
                status: "DRAFT",
                rejectionReason: null,
                approvedAt: null,
                approvedById: null,
            },
        });

        return count > 0;
    }

    async deleteDraft(companyId: string, id: string, tx: Prisma.TransactionClient) {
        const { count } = await tx.employeeTimeEntry.deleteMany({
            where: { id, companyId, status: "DRAFT" },
        });

        return count > 0;
    }

    // Conditional on the expected status, so concurrent transitions cannot overwrite each other.
    async transition(
        companyId: string,
        id: string,
        from: TimeEntryStatus,
        data: Prisma.EmployeeTimeEntryUpdateManyMutationInput & { approvedById?: string | null },
        tx: Prisma.TransactionClient,
    ) {
        const { count } = await tx.employeeTimeEntry.updateMany({
            where: { id, companyId, status: from },
            data,
        });

        return count > 0;
    }
}

export const timeEntryRepository = new TimeEntryRepository();
