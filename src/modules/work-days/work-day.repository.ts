import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";
import { isTransactionConflict } from "#utils/transaction.util.js";

import { WORK_DAY_MESSAGES, WORK_DAY_TRANSACTION_MAX_ATTEMPTS } from "./work-day.constants.js";

import type { PrismaClient, WorkDayStatus } from "@prisma/client";

type Tx = Prisma.TransactionClient;

const entrySelect = {
    id: true,
    projectId: true,
    typeId: true,
    minutes: true,
    comment: true,
    createdAt: true,
    updatedAt: true,
    project: { select: { title: true } },
    type: { select: { timeType: { select: { name: true, codeName: true } } } },
} satisfies Prisma.EmployeeTimeEntrySelect;

const workDaySelect = {
    id: true,
    employeeId: true,
    workDate: true,
    status: true,
    submittedAt: true,
    reviewedById: true,
    reviewedAt: true,
    rejectionReason: true,
    createdAt: true,
    updatedAt: true,
    entries: { select: entrySelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
} satisfies Prisma.EmployeeWorkDaySelect;

// A month grid also names the people on each day, including dismissed ones.
const periodSelect = {
    ...workDaySelect,
    employee: { select: { fullName: true, position: true } },
    reviewer: { select: { fullName: true } },
} satisfies Prisma.EmployeeWorkDaySelect;

export type WorkDayRecord = Prisma.EmployeeWorkDayGetPayload<{ select: typeof workDaySelect }>;

type NewEntry = {
    workDayId: string;
    employeeId: string;
    projectId: string;
    typeId: string;
    minutes: number;
    comment: string | null;
};
type EntryChanges = {
    minutes?: number;
    comment?: string | null;
    projectId?: string;
    typeId?: string;
};

// A lost race on a new day (one per employee and date) or a new entry (one per day, project and
// type) is retried: the next attempt finds the row and merges into it.
function isRetryableDuplicate(error: Prisma.PrismaClientKnownRequestError) {
    if (error.code !== "P2002") return false;
    const details = `${error.message} ${JSON.stringify(error.meta ?? {})}`;

    return details.includes("work_date") || details.includes("work_day_id");
}

export class WorkDayRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < WORK_DAY_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                });
            } catch (error: unknown) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
                if (!isTransactionConflict(error) && !isRetryableDuplicate(error)) throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, WORK_DAY_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getActorEmployeeId(companyId: string, userId: string) {
        const account = await this.db.userAccount.findFirst({
            where: { id: userId, companyId, isActive: true, employee: { deletedAt: null } },
            select: { employeeId: true },
        });

        return account?.employeeId ?? null;
    }

    // Role of the account that belongs to an employee; decides who may review that employee's days.
    async getEmployeeRole(companyId: string, employeeId: string, tx: Tx) {
        const account = await tx.userAccount.findFirst({
            where: { employeeId, companyId, isActive: true },
            select: { roleKey: true },
        });

        return account?.roleKey ?? null;
    }

    // Pending, approved or completed leave covering the day.
    async hasLeaveOn(companyId: string, employeeId: string, day: Date, tx: Tx) {
        const leave = await tx.employeeLeaveRequest.findFirst({
            where: {
                companyId,
                employeeId,
                status: { in: ["PENDING", "APPROVED", "COMPLETED"] },
                startDate: { lte: day },
                endDate: { gte: day },
            },
            select: { id: true },
        });

        return leave !== null;
    }

    // Hour types belong to projects: the type must be an active version in the entry's own
    // project, and its company type must not be switched off.
    async activeTypeExists(companyId: string, projectId: string, typeId: string, tx: Tx) {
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

    // Hours can only be logged on an active project of the company that is the employee's own:
    // they are a member of it or its owner.
    async activeProjectOfEmployeeExists(
        companyId: string,
        employeeId: string,
        projectId: string,
        tx: Tx,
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

    async getDayById(companyId: string, id: string, tx: Tx | PrismaClient = this.db) {
        return await tx.employeeWorkDay.findFirst({
            where: { id, companyId },
            select: workDaySelect,
        });
    }

    async findDay(companyId: string, employeeId: string, workDate: Date, tx: Tx) {
        return await tx.employeeWorkDay.findFirst({
            where: { companyId, employeeId, workDate },
            select: { id: true, status: true },
        });
    }

    async createDay(companyId: string, employeeId: string, workDate: Date, tx: Tx) {
        return await tx.employeeWorkDay.create({
            data: { companyId, employeeId, workDate },
            select: { id: true, status: true },
        });
    }

    // Every change of a day's entries starts here: the conditional update locks the day row, so
    // changes of one day run one after another, and the first change of a rejected day returns it
    // to DRAFT without its review.
    async lockEditable(companyId: string, id: string, tx: Tx) {
        const { count } = await tx.employeeWorkDay.updateMany({
            where: { id, companyId, status: { in: ["DRAFT", "REJECTED"] } },
            data: {
                status: "DRAFT",
                submittedAt: null,
                reviewedById: null,
                reviewedAt: null,
                rejectionReason: null,
            },
        });

        return count > 0;
    }

    async getDayMinutes(workDayId: string, exceptEntryId: string | null, tx: Tx) {
        const { _sum } = await tx.employeeTimeEntry.aggregate({
            where: { workDayId, ...(exceptEntryId ? { id: { not: exceptEntryId } } : {}) },
            _sum: { minutes: true },
        });

        return _sum.minutes ?? 0;
    }

    async findEntry(workDayId: string, projectId: string, typeId: string, tx: Tx) {
        return await tx.employeeTimeEntry.findFirst({
            where: { workDayId, projectId, typeId },
            select: { id: true, minutes: true, comment: true },
        });
    }

    async getEntryById(companyId: string, id: string, tx: Tx) {
        return await tx.employeeTimeEntry.findFirst({
            where: { id, companyId },
            select: {
                id: true,
                workDayId: true,
                employeeId: true,
                projectId: true,
                typeId: true,
                minutes: true,
                workDay: { select: { workDate: true } },
            },
        });
    }

    async createEntry(companyId: string, data: NewEntry, tx: Tx) {
        await tx.employeeTimeEntry.create({ data: { ...data, companyId } });
    }

    async updateEntry(id: string, data: EntryChanges, tx: Tx) {
        await tx.employeeTimeEntry.update({ where: { id }, data });
    }

    async deleteEntry(id: string, tx: Tx) {
        await tx.employeeTimeEntry.delete({ where: { id } });
    }

    // Conditional on the expected status, so concurrent transitions cannot overwrite each other.
    async transition(
        companyId: string,
        id: string,
        from: WorkDayStatus,
        data: Prisma.EmployeeWorkDayUncheckedUpdateManyInput,
        tx: Tx,
    ) {
        const { count } = await tx.employeeWorkDay.updateMany({
            where: { id, companyId, status: from },
            data,
        });

        return count > 0;
    }

    // Entries go with the day (ON DELETE CASCADE).
    async deleteDay(companyId: string, id: string, statuses: WorkDayStatus[], tx: Tx) {
        const { count } = await tx.employeeWorkDay.deleteMany({
            where: { id, companyId, status: { in: statuses } },
        });

        return count > 0;
    }

    async listEmployees(where: Prisma.EmployeeWhereInput) {
        return await this.db.employee.findMany({
            where,
            select: { id: true, fullName: true, position: true, imageId: true },
            orderBy: [{ fullName: "asc" }, { id: "asc" }],
        });
    }

    async listPeriod(where: Prisma.EmployeeWorkDayWhereInput) {
        return await this.db.employeeWorkDay.findMany({
            where,
            select: periodSelect,
            orderBy: [{ workDate: "asc" }, { employeeId: "asc" }],
        });
    }

    async list(where: Prisma.EmployeeWorkDayWhereInput, skip: number, take: number) {
        return await this.db.employeeWorkDay.findMany({
            where,
            select: workDaySelect,
            orderBy: [{ workDate: "asc" }, { employeeId: "asc" }, { id: "asc" }],
            skip,
            take,
        });
    }
}

export const workDayRepository = new WorkDayRepository();
