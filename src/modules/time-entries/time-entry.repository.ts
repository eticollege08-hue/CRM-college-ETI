import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    TIME_ENTRY_DAILY_UNIQUE_INDEX,
    TIME_ENTRY_MESSAGES,
    TIME_ENTRY_TRANSACTION_MAX_ATTEMPTS,
} from "./time-entry.constants.js";

import type { PrismaClient, TimeEntryStatus } from "@prisma/client";

const timeEntrySelect = {
    id: true,
    employeeId: true,
    typeId: true,
    projectId: true,
    workDate: true,
    minutes: true,
    status: true,
    rejectionReason: true,
    approvedAt: true,
    approvedById: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EmployeeTimeEntrySelect;

type EntryChanges = {
    workDate?: Date;
    minutes?: number;
    typeId?: string;
    projectId?: string;
};
type NewEntry = {
    employeeId: string;
    typeId: string;
    projectId: string;
    workDate: Date;
    minutes: number;
};
type DaySlot = { workDate: Date; projectId: string; typeId: string };

// Prisma names a partial unique index either by name or by its columns, depending on the version.
function isDailyDuplicate(error: Prisma.PrismaClientKnownRequestError) {
    const details = `${error.message} ${JSON.stringify(error.meta ?? {})}`;

    return (
        error.code === "P2002" &&
        (details.includes(TIME_ENTRY_DAILY_UNIQUE_INDEX) || details.includes("work_date"))
    );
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
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                // The partial unique index on day, project and type lost a concurrent race.
                if (isDailyDuplicate(error)) {
                    throw new ApiError(HttpStatus.CONFLICT, TIME_ENTRY_MESSAGES.DUPLICATE);
                }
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

    // Another not rejected entry of the same day, project and type.
    async hasDuplicate(
        companyId: string,
        employeeId: string,
        slot: DaySlot,
        excludeId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        const duplicate = await tx.employeeTimeEntry.findFirst({
            where: {
                companyId,
                employeeId,
                ...slot,
                status: { not: "REJECTED" },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            select: { id: true },
        });

        return duplicate !== null;
    }

    // Minutes of the employee's other not rejected entries on the day.
    async getDayMinutes(
        companyId: string,
        employeeId: string,
        workDate: Date,
        excludeId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        const { _sum } = await tx.employeeTimeEntry.aggregate({
            where: {
                companyId,
                employeeId,
                workDate,
                status: { not: "REJECTED" },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            _sum: { minutes: true },
        });

        return _sum.minutes ?? 0;
    }

    async listByDate(
        companyId: string,
        employeeId: string,
        from: Date,
        to: Date,
        skip: number,
        take: number,
    ) {
        return await this.db.employeeTimeEntry.findMany({
            where: { companyId, employeeId, workDate: { gte: from, lte: to } },
            select: timeEntrySelect,
            orderBy: [{ workDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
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
    async update(companyId: string, id: string, data: EntryChanges, tx: Prisma.TransactionClient) {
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
