import { Prisma } from "@prisma/client";

import prisma from "#config/prisma.config.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import {
    EVENT_MESSAGES,
    EVENT_TRANSACTION_MAX_ATTEMPTS,
    EVENT_TRANSACTION_MAX_WAIT_MS,
    EVENT_TRANSACTION_TIMEOUT_MS,
} from "./event.constants.js";

import type { PrismaClient } from "@prisma/client";
import type { EventRecordWrite } from "./event.types.js";

const eventInclude = {
    participants: {
        orderBy: { employeeId: "asc" },
        select: {
            employee: { select: { id: true, fullName: true, imageId: true, position: true } },
        },
    },
    room: {
        select: { id: true, name: true, capacity: true, tags: true },
    },
} satisfies Prisma.EventInclude;

export class EventRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    async transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < EVENT_TRANSACTION_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.db.$transaction(operation, {
                    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                    timeout: EVENT_TRANSACTION_TIMEOUT_MS,
                    maxWait: EVENT_TRANSACTION_MAX_WAIT_MS,
                });
            } catch (error: unknown) {
                if (
                    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
                    error.code !== "P2034"
                )
                    throw error;
            }
        }
        throw new ApiError(HttpStatus.CONFLICT, EVENT_MESSAGES.TRANSACTION_CONFLICT);
    }

    async getById(id: string, companyId: string, tx: Prisma.TransactionClient = this.db) {
        return await tx.event.findUnique({ where: { id, companyId }, include: eventInclude });
    }

    async getRange(
        from: Date,
        to: Date,
        companyId: string,
        person?: { accountId: string; employeeId: string | null },
    ) {
        const personal = person && {
            OR: [
                { ownerAccountId: person.accountId },
                ...(person.employeeId
                    ? [{ participants: { some: { employeeId: person.employeeId } } }]
                    : []),
            ],
        };
        return await this.db.event.findMany({
            where: { companyId, startsAt: { lt: to }, endsAt: { gt: from }, ...personal },
            orderBy: [{ startsAt: "asc" }, { id: "asc" }],
            include: eventInclude,
        });
    }

    async getParticipantRange(employeeId: string, companyId: string, from: Date, to: Date) {
        return await this.db.event.findMany({
            where: {
                companyId,
                startsAt: { lt: to },
                endsAt: { gt: from },
                participants: { some: { employeeId } },
            },
            select: { title: true, startsAt: true, endsAt: true },
        });
    }

    // Resolved merge conflict: include companyId for employee filtering
    async getEmployees(ids: string[], companyId: string, tx: Prisma.TransactionClient) {
        return await tx.employee.findMany({
            where: { id: { in: ids }, companyId, deletedAt: null },
            select: { id: true },
        });
    }

    // Login emails of participants with an active account; others have no one to invite.
    async getAttendeeEmails(ids: string[], companyId: string, tx: Prisma.TransactionClient) {
        const accounts = await tx.userAccount.findMany({
            where: { employeeId: { in: ids }, companyId, isActive: true },
            orderBy: { email: "asc" },
            select: { email: true },
        });
        return accounts.map(({ email }) => email);
    }

    async hasConflict(
        ids: string[],
        startsAt: Date,
        endsAt: Date,
        companyId: string,
        tx: Prisma.TransactionClient,
        excludeId?: string,
    ) {
        const conflict = await tx.event.findFirst({
            where: {
                ...(excludeId ? { id: { not: excludeId } } : {}),
                companyId,
                startsAt: { lt: endsAt },
                endsAt: { gt: startsAt },
                participants: { some: { employeeId: { in: ids } } },
            },
            select: { id: true },
        });
        return conflict !== null;
    }

    async getRoom(roomId: string, companyId: string, tx: Prisma.TransactionClient) {
        return await tx.room.findUnique({
            where: { id: roomId, companyId },
            select: { id: true, capacity: true },
        });
    }

    async hasRoomConflict(
        roomId: string,
        startsAt: Date,
        endsAt: Date,
        companyId: string,
        tx: Prisma.TransactionClient,
        excludeId?: string,
    ) {
        const conflict = await tx.event.findFirst({
            where: {
                ...(excludeId ? { id: { not: excludeId } } : {}),
                companyId,
                roomId,
                startsAt: { lt: endsAt },
                endsAt: { gt: startsAt },
            },
            select: { id: true },
        });
        return conflict !== null;
    }

    // The ID is chosen by the service so a retried transaction reuses the same Google event ID.
    async create(
        id: string,
        ownerAccountId: string,
        companyId: string,
        data: EventRecordWrite,
        ids: string[],
        tx: Prisma.TransactionClient,
    ) {
        return await tx.event.create({
            data: {
                ...data,
                id,
                ownerAccountId,
                companyId,
                participants: { create: ids.map((employeeId) => ({ employeeId })) },
            },
            include: eventInclude,
        });
    }

    async update(
        id: string,
        companyId: string,
        data: EventRecordWrite,
        ids: string[],
        tx: Prisma.TransactionClient,
    ) {
        return await tx.event.update({
            where: { id, companyId },
            data: {
                ...data,
                participants: { deleteMany: {}, create: ids.map((employeeId) => ({ employeeId })) },
            },
            include: eventInclude,
        });
    }

    async getByLeaveRequest(
        leaveRequestId: string,
        companyId: string,
        tx: Prisma.TransactionClient,
    ) {
        return await tx.event.findFirst({
            where: { leaveRequestId, companyId },
            include: eventInclude,
        });
    }

    async delete(id: string, companyId: string, tx: Prisma.TransactionClient) {
        await tx.event.delete({ where: { id, companyId } });
    }
}

export const eventRepository = new EventRepository();
