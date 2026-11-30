import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_MESSAGES } from "../../src/modules/payrolls/payroll.constants.js";
import { PayrollService, validatePeriod } from "../../src/modules/payrolls/payroll.service.js";

import type { PayrollStatus, Prisma } from "@prisma/client";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PayrollSettingsService } from "../../src/modules/payroll-settings/payroll-settings.service.js";
import type { PayrollRepository } from "../../src/modules/payrolls/payroll.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const NEW_ID = "22222222-2222-4222-8222-222222222222";
const tx = {} as Prisma.TransactionClient;
const day = (d: number) => new Date(Date.UTC(2026, 10, d));
const createdAt = day(28);

const current = {
    id: ID,
    periodStart: day(1),
    periodEnd: day(16),
    workingHours: 80,
    status: "OPEN" as PayrollStatus,
    createdAt,
};

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        getActiveList: vi.fn(),
        getActiveById: vi.fn(),
        findActiveOverlap: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        deactivate: vi.fn().mockResolvedValue(true),
        moveEntries: vi.fn(),
        transition: vi.fn().mockResolvedValue(true),
        hasLinkedDataOutside: vi.fn().mockResolvedValue(false),
        findActiveAt: vi.fn().mockResolvedValue(null),
        listActiveOverlapping: vi.fn().mockResolvedValue([]),
    };
    const payrollEntries = {
        createForPayroll: vi.fn(),
        recalculateForPeriod: vi.fn(),
        hasLinkedData: vi.fn().mockResolvedValue(false),
        deleteForPayroll: vi.fn(),
        hasNonRejectedPayments: vi.fn().mockResolvedValue(false),
        hasPendingTime: vi.fn().mockResolvedValue(false),
        isFullyPaid: vi.fn().mockResolvedValue(true),
    };
    const settings = { getStartDays: vi.fn().mockResolvedValue([1]) };
    const service = new PayrollService(
        repository as unknown as PayrollRepository,
        payrollEntries as unknown as PayrollEntryService,
        settings as unknown as PayrollSettingsService,
    );

    return { repository, payrollEntries, settings, service };
}

describe("validatePeriod", () => {
    it.each([
        ["equal bounds", day(1), day(1)],
        ["start after end", day(2), day(1)],
    ])("rejects %s with 422", (_name, periodStart, periodEnd) => {
        expect(() => validatePeriod({ periodStart, periodEnd })).toThrow(
            PAYROLL_MESSAGES.INVALID_PERIOD,
        );
    });

    it("accepts a valid period", () => {
        expect(() => validatePeriod({ periodStart: day(1), periodEnd: day(16) })).not.toThrow();
    });
});

describe("PayrollService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("lists and reads only active payrolls of the company", async () => {
        const { repository, service } = makeService();
        repository.getActiveList.mockResolvedValue([current]);
        repository.getActiveById.mockResolvedValue(current);

        await expect(service.getAll(COMPANY_ID)).resolves.toEqual([current]);
        await expect(service.getById(COMPANY_ID, ID)).resolves.toEqual(current);
        expect(repository.getActiveById).toHaveBeenCalledWith(COMPANY_ID, ID);
    });

    it("returns 404 for a missing, foreign or inactive payroll", async () => {
        const { repository, service } = makeService();
        repository.getActiveById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
    });

    describe("ensurePayrollAt", () => {
        // Kyiv midnight as an instant (UTC+2 in November and December).
        const kyiv = (date: string) =>
            new Date(new Date(`${date}T00:00:00Z`).getTime() - 2 * 3600e3);
        const at = new Date("2026-11-20T10:00:00.000Z");

        it("returns the payroll that already covers the moment", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.findActiveAt.mockResolvedValue(current);

            await expect(service.ensurePayrollAt(COMPANY_ID, at, tx)).resolves.toBe(current);
            expect(repository.create).not.toHaveBeenCalled();
            expect(payrollEntries.createForPayroll).not.toHaveBeenCalled();
        });

        it("opens the period from the settings with working hours and entries", async () => {
            const { repository, payrollEntries, settings, service } = makeService();
            settings.getStartDays.mockResolvedValue([1, 16]);
            const created = { ...current, id: NEW_ID };
            repository.create.mockResolvedValue(created);

            await expect(service.ensurePayrollAt(COMPANY_ID, at, tx)).resolves.toBe(created);

            // 16 Nov – 1 Dec 2026, Kyiv dates: 11 weekdays.
            expect(repository.create).toHaveBeenCalledWith(
                COMPANY_ID,
                {
                    periodStart: kyiv("2026-11-16"),
                    periodEnd: kyiv("2026-12-01"),
                    workingHours: 88,
                },
                tx,
            );
            expect(settings.getStartDays).toHaveBeenCalledWith(COMPANY_ID, tx);
            expect(payrollEntries.createForPayroll).toHaveBeenCalledWith(COMPANY_ID, created, tx);
        });

        it("starts after a payroll that already reaches into the period", async () => {
            const { repository, service } = makeService();
            repository.listActiveOverlapping.mockResolvedValue([
                { periodStart: kyiv("2026-10-25"), periodEnd: kyiv("2026-11-10") },
            ]);
            repository.create.mockResolvedValue(current);

            await service.ensurePayrollAt(COMPANY_ID, at, tx);

            expect(repository.create).toHaveBeenCalledWith(
                COMPANY_ID,
                expect.objectContaining({
                    periodStart: kyiv("2026-11-10"),
                    periodEnd: kyiv("2026-12-01"),
                }),
                tx,
            );
        });

        it("ends where a later payroll already starts", async () => {
            const { repository, service } = makeService();
            repository.listActiveOverlapping.mockResolvedValue([
                { periodStart: kyiv("2026-11-25"), periodEnd: kyiv("2026-12-25") },
            ]);
            repository.create.mockResolvedValue(current);

            await service.ensurePayrollAt(COMPANY_ID, at, tx);

            expect(repository.create).toHaveBeenCalledWith(
                COMPANY_ID,
                expect.objectContaining({
                    periodStart: kyiv("2026-11-01"),
                    periodEnd: kyiv("2026-11-25"),
                }),
                tx,
            );
        });
    });

    describe("update", () => {
        it("deactivates the old row, creates a new one and moves its entries", async () => {
            const { repository, payrollEntries, service } = makeService();
            const updated = { id: NEW_ID, periodStart: day(1), periodEnd: day(15), createdAt };
            repository.getActiveById.mockResolvedValue(current);
            repository.create.mockResolvedValue(updated);

            await expect(service.update(COMPANY_ID, ID, { periodEnd: day(15) })).resolves.toEqual(
                updated,
            );

            const period = { periodStart: day(1), periodEnd: day(15) };
            expect(repository.findActiveOverlap).toHaveBeenCalledWith(COMPANY_ID, period, ID, tx);
            expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
            expect(repository.create).toHaveBeenCalledWith(
                COMPANY_ID,
                { ...period, workingHours: 80 },
                tx,
            );
            expect(repository.moveEntries).toHaveBeenCalledWith(COMPANY_ID, ID, NEW_ID, tx);
            expect(payrollEntries.recalculateForPeriod).toHaveBeenCalledWith(
                COMPANY_ID,
                updated,
                tx,
            );
            // Deactivating first keeps the exclusion constraint from seeing two active rows.
            expect(repository.deactivate.mock.invocationCallOrder[0]).toBeLessThan(
                repository.create.mock.invocationCallOrder[0],
            );
        });

        it("validates the merged period", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);

            await expect(
                service.update(COMPANY_ID, ID, { periodStart: day(20) }),
            ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
            expect(repository.deactivate).not.toHaveBeenCalled();
        });

        it("rejects a period change that would leave linked hours or adjustments outside", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);
            repository.hasLinkedDataOutside.mockResolvedValue(true);

            await expect(
                service.update(COMPANY_ID, ID, { periodEnd: day(10) }),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_MESSAGES.WOULD_UNLINK,
            });
            expect(repository.hasLinkedDataOutside).toHaveBeenCalledWith(
                COMPANY_ID,
                ID,
                current,
                { periodStart: day(1), periodEnd: day(10) },
                tx,
            );
            expect(repository.deactivate).not.toHaveBeenCalled();
        });

        it("rejects an update that overlaps another active payroll", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);
            repository.findActiveOverlap.mockResolvedValue({ id: "other" });

            await expect(
                service.update(COMPANY_ID, ID, { periodEnd: day(20) }),
            ).rejects.toMatchObject({ message: PAYROLL_MESSAGES.OVERLAP });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("returns 404 for a missing or inactive payroll", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(null);

            await expect(
                service.update(COMPANY_ID, ID, { periodEnd: day(20) }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        });

        it("returns 404 when a concurrent request already versioned the row", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);
            repository.deactivate.mockResolvedValue(false);

            await expect(
                service.update(COMPANY_ID, ID, { periodEnd: day(15) }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
            expect(repository.create).not.toHaveBeenCalled();
        });
    });

    describe("delete", () => {
        it("soft-deletes a payroll and removes its empty entries", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);

            await service.delete(COMPANY_ID, ID);

            expect(payrollEntries.hasLinkedData).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
            expect(repository.deactivate).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
            expect(payrollEntries.deleteForPayroll).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
        });

        it("rejects deleting a payroll with hours, adjustments or payments", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActiveById.mockResolvedValue(current);
            payrollEntries.hasLinkedData.mockResolvedValue(true);

            await expect(service.delete(COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_MESSAGES.HAS_ENTRIES,
            });
            expect(repository.deactivate).not.toHaveBeenCalled();
        });

        it("returns 404 for a missing payroll", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(null);

            await expect(service.delete(COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });

    describe("status", () => {
        const withStatus = (status: PayrollStatus) => ({ ...current, status });

        it.each(["CLOSED", "PAID"] as const)(
            "rejects changing a %s payroll period",
            async (status) => {
                const { repository, service } = makeService();
                repository.getActiveById.mockResolvedValue(withStatus(status));

                await expect(
                    service.update(COMPANY_ID, ID, { periodEnd: day(15) }),
                ).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: PAYROLL_MESSAGES.NOT_OPEN,
                });
                expect(repository.deactivate).not.toHaveBeenCalled();
            },
        );

        it.each(["CLOSED", "PAID"] as const)("rejects deleting a %s payroll", async (status) => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus(status));

            await expect(service.delete(COMPANY_ID, ID)).rejects.toMatchObject({
                message: PAYROLL_MESSAGES.NOT_OPEN,
            });
            expect(repository.deactivate).not.toHaveBeenCalled();
        });

        it("closes an OPEN payroll with a conditional transition", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("OPEN"));

            await expect(service.close(COMPANY_ID, ID)).resolves.toMatchObject({
                status: "CLOSED",
            });
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ID,
                "OPEN",
                "CLOSED",
                tx,
            );
        });

        it("refuses to close while time entries of the period are PENDING", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("OPEN"));
            payrollEntries.hasPendingTime.mockResolvedValue(true);

            await expect(service.close(COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_MESSAGES.HAS_PENDING_TIME,
            });
            expect(payrollEntries.hasPendingTime).toHaveBeenCalledWith(
                COMPANY_ID,
                withStatus("OPEN"),
                tx,
            );
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("rejects closing a payroll that is not OPEN", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("CLOSED"));

            await expect(service.close(COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_MESSAGES.NOT_CLOSABLE,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("reports a status change that raced the transition", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("OPEN"));
            repository.transition.mockResolvedValue(false);

            await expect(service.close(COMPANY_ID, ID)).rejects.toMatchObject({
                message: PAYROLL_MESSAGES.NOT_CLOSABLE,
            });
        });

        it("reopens a CLOSED payroll without payments", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("CLOSED"));

            await expect(service.reopen(COMPANY_ID, ID)).resolves.toMatchObject({ status: "OPEN" });
            expect(payrollEntries.hasNonRejectedPayments).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ID,
                "CLOSED",
                "OPEN",
                tx,
            );
        });

        it("refuses to reopen while any non-rejected payment exists", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActiveById.mockResolvedValue(withStatus("CLOSED"));
            payrollEntries.hasNonRejectedPayments.mockResolvedValue(true);

            await expect(service.reopen(COMPANY_ID, ID)).rejects.toMatchObject({
                message: PAYROLL_MESSAGES.NOT_REOPENABLE,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("returns 404 for a payroll of another company", async () => {
            const { repository, service } = makeService();
            repository.getActiveById.mockResolvedValue(null);

            await expect(service.close(COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });
});
