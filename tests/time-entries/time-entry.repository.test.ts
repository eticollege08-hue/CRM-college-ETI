import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_ENTRY_MESSAGES } from "../../src/modules/time-entries/time-entry.constants.js";
import {
    isOverlapViolation,
    TimeEntryRepository,
} from "../../src/modules/time-entries/time-entry.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const at = (time: string) => new Date(`2026-11-27T${time}:00.000Z`);

function makeRepository() {
    const tx = {
        employeeTimeEntry: {
            findFirst: vi.fn().mockResolvedValue(null),
            findMany: vi.fn().mockResolvedValue([]),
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

    it("checks overlap with the half-open condition, excluding the edited entry", async () => {
        const { raw, tx, repository } = makeRepository();

        await repository.findOverlap(
            COMPANY_ID,
            EMPLOYEE_ID,
            { startedAt: at("10:00"), endedAt: at("11:00") },
            ID,
            tx,
        );

        expect(raw.employeeTimeEntry.findFirst).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                // Strict comparisons: an entry ending at 10:00 is adjacent, not overlapping.
                startedAt: { lt: at("11:00") },
                endedAt: { gt: at("10:00") },
                id: { not: ID },
            },
            select: { id: true },
        });
    });

    it("does not exclude anything on create", async () => {
        const { raw, tx, repository } = makeRepository();

        await repository.findOverlap(
            COMPANY_ID,
            EMPLOYEE_ID,
            { startedAt: at("10:00"), endedAt: at("11:00") },
            null,
            tx,
        );

        expect(raw.employeeTimeEntry.findFirst.mock.calls[0][0].where).not.toHaveProperty("id");
    });

    it("lists by startedAt within the inclusive range only, sorted ascending", async () => {
        const { raw, repository } = makeRepository();

        await repository.listByStart(COMPANY_ID, EMPLOYEE_ID, at("09:00"), at("18:00"), 25, 26);

        expect(raw.employeeTimeEntry.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    startedAt: { gte: at("09:00"), lte: at("18:00") },
                },
                orderBy: [{ startedAt: "asc" }, { id: "asc" }],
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
            title: "Sprint planning",
            description: "Q1 goals",
            startedAt: at("09:00"),
            endedAt: at("10:00"),
        };

        await repository.create(COMPANY_ID, data, tx);

        expect(raw.employeeTimeEntry.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: { ...data, companyId: COMPANY_ID, status: "DRAFT" } }),
        );
    });

    it("updates the interval only for DRAFT/REJECTED and resets review fields", async () => {
        const { raw, tx, repository } = makeRepository();
        const interval = { startedAt: at("09:00"), endedAt: at("10:00") };

        await expect(repository.updateInterval(COMPANY_ID, ID, interval, tx)).resolves.toBe(true);
        expect(raw.employeeTimeEntry.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: { in: ["DRAFT", "REJECTED"] } },
            data: {
                ...interval,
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

        it("maps the exclusion constraint violation to 409 overlap", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(
                new Error(
                    'conflicting key value violates exclusion constraint "employee_time_entry_no_overlap"',
                ),
            );

            await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.OVERLAP,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(1);
        });

        it("rethrows unrelated errors", async () => {
            const { db, repository } = makeRepository();
            const error = knownError("P2003");
            db.$transaction.mockRejectedValue(error);

            await expect(repository.transaction(async () => 1)).rejects.toBe(error);
        });
    });

    it("recognises only the overlap constraint", () => {
        expect(isOverlapViolation(new Error("employee_time_entry_no_overlap"))).toBe(true);
        expect(isOverlapViolation(new Error("other"))).toBe(false);
        expect(isOverlapViolation("employee_time_entry_no_overlap")).toBe(false);
    });
});
