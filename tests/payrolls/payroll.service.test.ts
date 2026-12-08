import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_MESSAGES } from "../../src/modules/payrolls/payroll.constants.js";
import { PayrollService } from "../../src/modules/payrolls/payroll.service.js";

import type { PayrollStatus } from "@prisma/client";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PayrollRepository } from "../../src/modules/payrolls/payroll.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const PAYROLL_ID = "payroll-1";
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const createdAt = new Date("2026-11-01T08:00:00.000Z");

function payrollRow(status: PayrollStatus = "OPEN") {
    return {
        id: PAYROLL_ID,
        periodStart: date("2026-11-01"),
        periodEnd: date("2026-12-01"),
        workingHours: 168,
        status,
        createdAt,
        updatedAt: createdAt,
    };
}

function makeService() {
    const tx = { tx: true };
    const repository = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        getList: vi.fn().mockResolvedValue([payrollRow()]),
        getById: vi.fn().mockResolvedValue(payrollRow()),
        lockMonthShared: vi.fn().mockResolvedValue(null),
        lockForUpdate: vi.fn().mockResolvedValue({ id: PAYROLL_ID, status: "OPEN" }),
        create: vi.fn().mockResolvedValue(payrollRow()),
        transition: vi.fn().mockResolvedValue(true),
        hasUnreviewedDays: vi.fn().mockResolvedValue(false),
        hasPendingPaidLeave: vi.fn().mockResolvedValue(false),
        deleteDraftDays: vi.fn().mockResolvedValue(2),
        hasCommittedPayments: vi.fn().mockResolvedValue(false),
        listCompanyIds: vi.fn().mockResolvedValue(["company-1", "company-2"]),
    };
    const payrollEntries = { createForPayroll: vi.fn().mockResolvedValue(undefined) };
    const service = new PayrollService(
        repository as unknown as PayrollRepository,
        payrollEntries as unknown as PayrollEntryService,
    );

    return { service, repository, payrollEntries, tx };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T10:00:00.000Z"));
});

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("PayrollService reading", () => {
    it("returns month bounds as calendar days", async () => {
        const { service } = makeService();

        await expect(service.getById(COMPANY_ID, PAYROLL_ID)).resolves.toMatchObject({
            periodStart: "2026-11-01",
            periodEnd: "2026-12-01",
        });
    });

    it("hides a payroll of another company", async () => {
        const { service, repository } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
    });
});

describe("PayrollService.openMonth", () => {
    it("creates the month once and fills its entries", async () => {
        const { service, repository, payrollEntries, tx } = makeService();

        await expect(
            service.openMonth(COMPANY_ID, date("2026-11-27"), tx as never),
        ).resolves.toEqual({ id: PAYROLL_ID });
        expect(repository.lockMonthShared).toHaveBeenCalledWith(COMPANY_ID, date("2026-11-01"), tx);
        expect(repository.create).toHaveBeenCalledWith(
            COMPANY_ID,
            { periodStart: date("2026-11-01"), periodEnd: date("2026-12-01"), workingHours: 168 },
            tx,
        );
        expect(payrollEntries.createForPayroll).toHaveBeenCalledWith(COMPANY_ID, payrollRow(), tx);
    });

    it("returns the existing open month without creating another", async () => {
        const { service, repository, payrollEntries, tx } = makeService();
        repository.lockMonthShared.mockResolvedValue({ id: "existing", status: "OPEN" });

        await expect(
            service.openMonth(COMPANY_ID, date("2026-11-27"), tx as never),
        ).resolves.toEqual({ id: "existing" });
        expect(repository.create).not.toHaveBeenCalled();
        expect(payrollEntries.createForPayroll).not.toHaveBeenCalled();
    });

    it("refuses a closed month and a future month", async () => {
        const { service, repository, tx } = makeService();
        repository.lockMonthShared.mockResolvedValue({ id: "existing", status: "CLOSED" });

        await expect(
            service.openMonth(COMPANY_ID, date("2026-11-27"), tx as never),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_MESSAGES.MONTH_CLOSED,
        });
        await expect(
            service.openMonth(COMPANY_ID, date("2027-01-04"), tx as never),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_MESSAGES.FUTURE_MONTH,
        });
    });

    it("opens the current month of every company in its own transaction", async () => {
        const { service, repository } = makeService();

        await expect(service.openCurrentMonths()).resolves.toBe(2);

        expect(repository.transaction).toHaveBeenCalledTimes(2);
        expect(repository.create.mock.calls.map((call) => call[0])).toEqual([
            "company-1",
            "company-2",
        ]);
        expect(repository.create.mock.calls[0][1].periodStart).toEqual(date("2026-12-01"));
    });
});

describe("PayrollService.assertMonthOpen", () => {
    it("lets a month without payroll or with an open one through", async () => {
        const { service, repository, tx } = makeService();

        await expect(
            service.assertMonthOpen(COMPANY_ID, date("2026-11-27"), tx as never),
        ).resolves.toBeUndefined();
        repository.lockMonthShared.mockResolvedValue({ id: PAYROLL_ID, status: "OPEN" });
        await expect(
            service.assertMonthOpen(COMPANY_ID, date("2026-11-27"), tx as never),
        ).resolves.toBeUndefined();
    });

    it("refuses a closed or paid month", async () => {
        const { service, repository, tx } = makeService();
        repository.lockMonthShared.mockResolvedValue({ id: PAYROLL_ID, status: "PAID" });

        await expect(
            service.assertMonthOpen(COMPANY_ID, date("2026-11-27"), tx as never),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_MESSAGES.MONTH_CLOSED,
        });
    });
});

describe("PayrollService.close", () => {
    it("deletes the drafts of the ended month and closes it under the exclusive lock", async () => {
        const { service, repository, tx } = makeService();

        await expect(service.close(COMPANY_ID, PAYROLL_ID)).resolves.toMatchObject({
            status: "CLOSED",
            deletedDraftDays: 2,
        });
        expect(repository.lockForUpdate).toHaveBeenCalledWith(COMPANY_ID, PAYROLL_ID, tx);
        expect(repository.deleteDraftDays).toHaveBeenCalledWith(COMPANY_ID, payrollRow(), tx);
        expect(repository.transition).toHaveBeenCalledWith(
            COMPANY_ID,
            PAYROLL_ID,
            "OPEN",
            "CLOSED",
            tx,
        );
    });

    it("refuses a month that has not ended", async () => {
        const { service, repository } = makeService();
        vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));

        await expect(service.close(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.MONTH_NOT_ENDED,
        });
        expect(repository.deleteDraftDays).not.toHaveBeenCalled();
    });

    it("refuses while days or paid leave wait for a decision", async () => {
        const { service, repository } = makeService();
        repository.hasUnreviewedDays.mockResolvedValueOnce(true);
        await expect(service.close(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.HAS_UNREVIEWED_DAYS,
        });

        repository.hasPendingPaidLeave.mockResolvedValueOnce(true);
        await expect(service.close(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.HAS_PENDING_PAID_LEAVE,
        });
        expect(repository.deleteDraftDays).not.toHaveBeenCalled();
    });

    it("refuses a payroll that is not open and hides a missing one", async () => {
        const { service, repository } = makeService();
        repository.lockForUpdate.mockResolvedValueOnce({ id: PAYROLL_ID, status: "CLOSED" });
        await expect(service.close(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.NOT_CLOSABLE,
        });

        repository.lockForUpdate.mockResolvedValueOnce(null);
        await expect(service.close(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
    });
});

describe("PayrollService.reopen", () => {
    it("reopens a closed payroll without committed payments", async () => {
        const { service, repository, tx } = makeService();
        repository.lockForUpdate.mockResolvedValue({ id: PAYROLL_ID, status: "CLOSED" });

        await service.reopen(COMPANY_ID, PAYROLL_ID);

        expect(repository.transition).toHaveBeenCalledWith(
            COMPANY_ID,
            PAYROLL_ID,
            "CLOSED",
            "OPEN",
            tx,
        );
    });

    it("refuses when a payment commits money or the payroll is not closed", async () => {
        const { service, repository } = makeService();
        repository.lockForUpdate.mockResolvedValue({ id: PAYROLL_ID, status: "CLOSED" });
        repository.hasCommittedPayments.mockResolvedValueOnce(true);
        await expect(service.reopen(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.NOT_REOPENABLE,
        });

        repository.lockForUpdate.mockResolvedValue({ id: PAYROLL_ID, status: "PAID" });
        await expect(service.reopen(COMPANY_ID, PAYROLL_ID)).rejects.toMatchObject({
            message: PAYROLL_MESSAGES.NOT_REOPENABLE,
        });
        expect(repository.transition).not.toHaveBeenCalled();
    });
});
