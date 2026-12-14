import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { LEAVE_REQUEST_MESSAGES } from "../../src/modules/leave-requests/leave-request.constants.js";
import { LeaveRequestRepository } from "../../src/modules/leave-requests/leave-request.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";

function makeRepository() {
    const raw = {
        employeeLeaveRequest: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        hierarchy: { count: vi.fn().mockResolvedValue(0) },
    };
    const db = { ...raw, $transaction: vi.fn() };
    const repository = new LeaveRequestRepository(db as unknown as PrismaClient);

    return { db, raw, repository, tx: raw as unknown as Prisma.TransactionClient };
}

describe("LeaveRequestRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("sums approved days that are not used yet, except the given request", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.employeeLeaveRequest.findMany.mockResolvedValue([
            { days: 5, usedDays: 2 },
            { days: 3, usedDays: 0 },
        ]);

        await expect(
            repository.getReservedDays(COMPANY_ID, "employee-1", "type-1", "request-1", tx),
        ).resolves.toBe(6);
        expect(raw.employeeLeaveRequest.findMany.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            employeeId: "employee-1",
            timeTypeId: "type-1",
            status: "APPROVED",
            id: { not: "request-1" },
        });
    });

    it("looks for active requests sharing a day", async () => {
        const { raw, repository, tx } = makeRepository();
        const startDate = new Date("2026-12-14T00:00:00.000Z");
        const endDate = new Date("2026-12-18T00:00:00.000Z");

        await repository.hasOverlap(COMPANY_ID, "employee-1", { startDate, endDate }, null, tx);

        expect(raw.employeeLeaveRequest.findFirst.mock.calls[0]?.[0].where).toEqual({
            companyId: COMPANY_ID,
            employeeId: "employee-1",
            status: { in: ["PENDING", "APPROVED", "COMPLETED"] },
            startDate: { lte: endDate },
            endDate: { gte: startDate },
        });
    });

    it("changes status only from the expected one", async () => {
        const { raw, repository, tx } = makeRepository();
        raw.employeeLeaveRequest.updateMany.mockResolvedValue({ count: 0 });

        await expect(
            repository.transition(COMPANY_ID, "request-1", "PENDING", { status: "APPROVED" }, tx),
        ).resolves.toBe(false);
        expect(raw.employeeLeaveRequest.updateMany.mock.calls[0]?.[0].where).toEqual({
            id: "request-1",
            companyId: COMPANY_ID,
            status: "PENDING",
        });
    });

    describe("transaction", () => {
        it("turns the overlap exclusion constraint into a 409", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(
                new Error('violates exclusion constraint "employee_leave_request_no_overlap"'),
            );

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.OVERLAP,
            });
        });

        it("retries serialization failures three times", async () => {
            const { db, repository } = makeRepository();
            db.$transaction.mockRejectedValue(
                new Prisma.PrismaClientKnownRequestError("error", {
                    code: "P2034",
                    clientVersion: "5",
                }),
            );

            await expect(repository.transaction(vi.fn())).rejects.toMatchObject({
                message: LEAVE_REQUEST_MESSAGES.TRANSACTION_CONFLICT,
            });
            expect(db.$transaction).toHaveBeenCalledTimes(3);
            expect(db.$transaction.mock.calls[0]?.[1]).toMatchObject({
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            });
        });
    });
});
