import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_ENTRY_MESSAGES } from "../../src/modules/time-entries/time-entry.constants.js";
import { TimeEntryRepository } from "../../src/modules/time-entries/time-entry.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

function makeRepository() {
    const tx = {
        employeeTimeEntry: {
            findFirst: vi.fn().mockResolvedValue(null),
            findMany: vi.fn().mockResolvedValue([]),
            aggregate: vi.fn().mockResolvedValue({ _sum: { minutes: null } }),
            create: vi.fn().mockResolvedValue({}),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        userAccount: { findFirst: vi.fn() },
        project: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const db = { ...tx, $transaction: vi.fn() };
    const repository = new TimeEntryRepository(db as unknown as PrismaClient);

    return { db, tx: tx as unknown as Prisma.TransactionClient, raw: tx, repository };
}

function knownError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "5" });
}

describe("TimeEntryRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("finds a not rejected entry of the same day, project and type, except the edited one", async () => {
        const { raw, tx, repository } = makeRepository();
        const slot = { workDate: day("2026-11-27"), projectId: "project", typeId: "type" };
        raw.employeeTimeEntry.findFirst.mockResolvedValueOnce({ id: "other" });

        await expect(repository.hasDuplicate(COMPANY_ID, EMPLOYEE_ID, slot, ID, tx)).resolves.toBe(
            true,
        );
        expect(raw.employeeTimeEntry.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                ...slot,
                status: { not: "REJECTED" },
                id: { not: ID },
            },
            select: { id: true },
        });
        await expect(
            repository.hasDuplicate(COMPANY_ID, EMPLOYEE_ID, slot, null, tx),
        ).resolves.toBe(false);
        expect(raw.employeeTimeEntry.findFirst.mock.calls[1][0].where).not.toHaveProperty("id");
    });

    it("sums minutes of the other not rejected entries of the day", async () => {
        const { raw, tx, repository } = makeRepository();
        raw.employeeTimeEntry.aggregate.mockResolvedValueOnce({ _sum: { minutes: 600 } });

        await expect(
            repository.getDayMinutes(COMPANY_ID, EMPLOYEE_ID, day("2026-11-27"), ID, tx),
        ).resolves.toBe(600);
        expect(raw.employeeTimeEntry.aggregate).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                workDate: day("2026-11-27"),
                status: { not: "REJECTED" },
                id: { not: ID },
            },
            _sum: { minutes: true },
        });
        await expect(
            repository.getDayMinutes(COMPANY_ID, EMPLOYEE_ID, day("2026-11-27"), null, tx),
        ).resolves.toBe(0);
    });

    it("lists by work date within the inclusive range, sorted ascending", async () => {
        const { raw, repository } = makeRepository();

        await repository.listByDate(
            COMPANY_ID,
            EMPLOYEE_ID,
            day("2026-11-01"),
            day("2026-11-30"),
            25,
            26,
        );

        expect(raw.employeeTimeEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    workDate: { gte: day("2026-11-01"), lte: day("2026-11-30") },
                },
                orderBy: [{ workDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
                skip: 25,
                take: 26,
            }),
        );
    });

    it("accepts only an active project of the company that the employee owns or is on", async () => {
        const { raw, tx, repository } = makeRepository();
        raw.project.findFirst.mockResolvedValueOnce({ id: "project" });

        await expect(
            repository.activeProjectOfEmployeeExists(COMPANY_ID, EMPLOYEE_ID, "project", tx),
        ).resolves.toBe(true);
        expect(raw.project.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    id: "project",
                    companyId: COMPANY_ID,
                    isActive: true,
                    OR: [
                        { ownerId: EMPLOYEE_ID },
                        { memberships: { some: { employeeId: EMPLOYEE_ID } } },
                    ],
                },
            }),
        );
        await expect(
            repository.activeProjectOfEmployeeExists(COMPANY_ID, EMPLOYEE_ID, "other", tx),
        ).resolves.toBe(false);
    });

    it("creates entries as DRAFT in the caller's company", async () => {
        const { raw, tx, repository } = makeRepository();
        const data = {
            employeeId: EMPLOYEE_ID,
            typeId: "type",
            projectId: "project",
            workDate: day("2026-11-27"),
            minutes: 437,
        };

        await repository.create(COMPANY_ID, data, tx);

        expect(raw.employeeTimeEntry.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: { ...data, companyId: COMPANY_ID, status: "DRAFT" } }),
        );
    });

    it("updates only DRAFT/REJECTED entries and resets review fields", async () => {
        const { raw, tx, repository } = makeRepository();
        const changes = { workDate: day("2026-11-28"), minutes: 61 };

        await expect(repository.update(COMPANY_ID, ID, changes, tx)).resolves.toBe(true);
        expect(raw.employeeTimeEntry.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: { in: ["DRAFT", "REJECTED"] } },
            data: {
                ...changes,
                status: "DRAFT",
                rejectionReason: null,
                approvedAt: null,
                approvedById: null,
            },
        });
    });

    it("deletes only DRAFT entries and transitions only from the expected status", async () => {
        const { raw, tx, repository } = makeRepository();
        raw.employeeTimeEntry.updateMany.mockResolvedValueOnce({ count: 0 });

        await repository.deleteDraft(COMPANY_ID, ID, tx);
        const changed = await repository.transition(
            COMPANY_ID,
            ID,
            "PENDING",
            { status: "APPROVED" },
            tx,
        );

        expect(raw.employeeTimeEntry.deleteMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: "DRAFT" },
        });
        expect(raw.employeeTimeEntry.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: "PENDING" },
            data: { status: "APPROVED" },
        });
        expect(changed).toBe(false);
    });

    it("resolves the actor employee only for an active account in the JWT company", async () => {
        const { raw, repository } = makeRepository();
        raw.userAccount.findFirst.mockResolvedValue({ employeeId: EMPLOYEE_ID });

        await expect(repository.getActorEmployeeId(COMPANY_ID, "user-1")).resolves.toBe(
            EMPLOYEE_ID,
        );
        expect(raw.userAccount.findFirst).toHaveBeenCalledWith({
            where: {
                id: "user-1",
                companyId: COMPANY_ID,
                isActive: true,
                employee: { deletedAt: null },
            },
            select: { employeeId: true },
        });
    });

    describe("transaction", () => {
        it("runs Serializable and retries P2034 up to three times", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(knownError("P2034"));

            await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.TRANSACTION_CONFLICT,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(3);
            expect(db.$transaction.mock.calls[0][1]).toEqual({
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            });
        });

        it("maps a lost race on the daily unique index to 409 duplicate", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("failed", {
                    code: "P2002",
                    clientVersion: "5",
                    meta: { target: "employee_time_entry_daily_unique" },
                }),
            );

            await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.DUPLICATE,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(1);
        });

        it("rethrows other unique violations", async () => {
            const { db, repository } = makeRepository();
            const error = knownError("P2002");
            db.$transaction.mockRejectedValue(error);

            await expect(repository.transaction(async () => 1)).rejects.toBe(error);
        });

        it("rethrows unrelated errors", async () => {
            const { db, repository } = makeRepository();
            const error = knownError("P2003");
            db.$transaction.mockRejectedValue(error);

            await expect(repository.transaction(async () => 1)).rejects.toBe(error);
        });
    });
});
