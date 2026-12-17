import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PayrollRepository } from "../../src/modules/payrolls/payroll.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function knownError(code: string) {
    return new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "5.22.0" });
}

function makeRepository() {
    const client = {
        $transaction: vi.fn(),
        employeeWorkDay: {
            findFirst: vi.fn(),
            deleteMany: vi.fn().mockResolvedValue({ count: 3 }),
        },
    };
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: "payroll-1", status: "OPEN" }]) };
    const repository = new PayrollRepository(client as unknown as PrismaClient);

    return { client, tx, repository };
}

afterEach(() => {
    vi.clearAllMocks();
});

describe("PayrollRepository", () => {
    it("retries a lost race to open the same month and a serialization failure", async () => {
        const { client, repository } = makeRepository();
        client.$transaction
            .mockRejectedValueOnce(knownError("P2002"))
            .mockRejectedValueOnce(knownError("P2034"))
            .mockResolvedValueOnce("done");

        await expect(repository.transaction(async () => "done")).resolves.toBe("done");
        expect(client.$transaction).toHaveBeenCalledTimes(3);
        expect(client.$transaction.mock.calls[0][1]).toEqual({
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
    });

    it("gives up with 409 after three conflicts and rethrows other errors", async () => {
        const { client, repository } = makeRepository();
        client.$transaction.mockRejectedValue(knownError("P2034"));
        await expect(repository.transaction(async () => "done")).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
        });

        client.$transaction.mockRejectedValueOnce(knownError("P2003"));
        await expect(repository.transaction(async () => "done")).rejects.toMatchObject({
            code: "P2003",
        });
    });

    it("locks the month by its plain date and returns null without a payroll", async () => {
        const { tx, repository } = makeRepository();

        await expect(
            repository.lockMonthShared(COMPANY_ID, date("2026-11-01"), tx as never),
        ).resolves.toEqual({ id: "payroll-1", status: "OPEN" });
        const [sql, ...values] = tx.$queryRaw.mock.calls[0];
        expect(sql.join("?")).toContain("FOR SHARE");
        expect(values).toEqual([COMPANY_ID, "2026-11-01"]);

        tx.$queryRaw.mockResolvedValueOnce([]);
        await expect(
            repository.lockMonthShared(COMPANY_ID, date("2026-11-01"), tx as never),
        ).resolves.toBeNull();
    });

    it("deletes only the draft days of the month", async () => {
        const { client, repository } = makeRepository();
        const month = {
            periodStart: date("2026-11-01"),
            periodEnd: date("2026-12-01"),
            workingHours: 168,
        };

        await expect(repository.deleteDraftDays(COMPANY_ID, month, client as never)).resolves.toBe(
            3,
        );
        expect(client.employeeWorkDay.deleteMany).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                status: "DRAFT",
                workDate: { gte: month.periodStart, lt: month.periodEnd },
            },
        });
    });
});
