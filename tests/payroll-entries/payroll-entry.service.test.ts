import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_ENTRY_MESSAGES } from "../../src/modules/payroll-entries/payroll-entry.constants.js";
import {
    PayrollEntryService,
    calculateHourlyRate,
    calculateLineAmount,
    calculateTotal,
    durationHours,
} from "../../src/modules/payroll-entries/payroll-entry.service.js";

import type { PayrollEntryRepository } from "../../src/modules/payroll-entries/payroll-entry.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const D = (value: number | string) => new Prisma.Decimal(value);
const COMPANY_ID = "company-1";
const PAYROLL_ID = "payroll-1";
const ENTRY_ID = "entry-1";
const EMPLOYEE_ID = "employee-1";
const TYPE_ID = "type-1";
const tx = {} as Prisma.TransactionClient;
const at = (time: string) => new Date(`2026-11-20T${time}:00.000Z`);

const payroll = {
    id: PAYROLL_ID,
    periodStart: new Date("2026-11-16T00:00:00.000Z"),
    periodEnd: new Date("2026-12-01T00:00:00.000Z"),
    workingHours: 100,
};
const entry = { id: ENTRY_ID, currency: "UAH" as const, hourlyRate: D("200.0000") };
const time = {
    employeeId: EMPLOYEE_ID,
    typeId: TYPE_ID,
    startedAt: at("09:00"),
    endedAt: at("11:30"),
};

function makeService() {
    const repository = {
        listByPayroll: vi.fn(),
        getById: vi.fn(),
        findActivePayrollAt: vi.fn().mockResolvedValue(payroll),
        listActiveEmployeeSalaries: vi.fn().mockResolvedValue([]),
        getEmployeeSalary: vi.fn().mockResolvedValue({ salary: D(20000), currency: "UAH" }),
        createEntries: vi.fn(),
        findEntry: vi.fn().mockResolvedValue(entry),
        createEntry: vi.fn().mockResolvedValue(entry),
        getTimeType: vi.fn().mockResolvedValue({ name: "Overtime", multiplier: D("1.50") }),
        findLine: vi.fn().mockResolvedValue(null),
        createLine: vi.fn(),
        updateLine: vi.fn(),
        listApprovedTime: vi.fn().mockResolvedValue([]),
        listUnlinkedAdjustments: vi.fn().mockResolvedValue([]),
        linkAdjustment: vi.fn(),
        findAdjustmentLink: vi.fn(),
        deleteAdjustmentLink: vi.fn(),
        getTotalsInput: vi.fn().mockResolvedValue({ lineAmounts: [], adjustments: [] }),
        updateTotal: vi.fn(),
        listEntriesWithLines: vi.fn().mockResolvedValue([]),
        updateEntryRate: vi.fn(),
        updateLineRate: vi.fn(),
        hasLinkedData: vi.fn(),
        deleteEntries: vi.fn(),
    };
    const service = new PayrollEntryService(repository as unknown as PayrollEntryRepository);

    return { repository, service };
}

describe("payroll formulas", () => {
    it("hourly rate = salary / period working hours, 4 decimals", () => {
        expect(calculateHourlyRate(D(30000), 168).toString()).toBe("178.5714");
    });

    it("hourly rate is 0 without salary or working hours", () => {
        expect(calculateHourlyRate(null, 168).toString()).toBe("0");
        expect(calculateHourlyRate(D(30000), 0).toString()).toBe("0");
    });

    it("line amount = hours × multiplier × rate, 2 decimals", () => {
        expect(calculateLineAmount(D("2.5"), D("1.5"), D("178.5714")).toString()).toBe("669.64");
    });

    it("total = lines + bonuses − deductions", () => {
        const total = calculateTotal(
            [D("1000.10"), D("200")],
            [
                { type: "BONUS", amount: D(500) },
                { type: "DEDUCTION", amount: D("100.10") },
            ],
        );

        expect(total.toString()).toBe("1600");
    });

    it("measures duration in hours", () => {
        expect(durationHours(time).toString()).toBe("2.5");
    });
});

describe("PayrollEntryService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    describe("addApprovedTime", () => {
        it("creates a line with the entry rate and the type multiplier, then recalculates", async () => {
            const { repository, service } = makeService();
            repository.getTotalsInput.mockResolvedValue({
                lineAmounts: [D("750.00")],
                adjustments: [],
            });

            await expect(service.addApprovedTime(COMPANY_ID, time, tx)).resolves.toBe(true);

            expect(repository.findActivePayrollAt).toHaveBeenCalledWith(
                COMPANY_ID,
                time.startedAt,
                tx,
            );
            expect(repository.createLine).toHaveBeenCalledWith(
                {
                    companyId: COMPANY_ID,
                    payrollEntryId: ENTRY_ID,
                    timeTypeId: TYPE_ID,
                    typeName: "Overtime",
                    hours: D("2.5"),
                    multiplier: D("1.50"),
                    hourlyRate: D("200.0000"),
                    // 2.5 h × 1.5 × 200
                    amount: D("750"),
                },
                tx,
            );
            expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D("750"), tx);
        });

        it("adds hours to the existing line of the same type", async () => {
            const { repository, service } = makeService();
            repository.findLine.mockResolvedValue({ id: "line-1", hours: D("4") });

            await service.addApprovedTime(COMPANY_ID, time, tx);

            expect(repository.updateLine).toHaveBeenCalledWith(
                "line-1",
                { hours: D("6.5"), amount: D("1950") },
                tx,
            );
            expect(repository.createLine).not.toHaveBeenCalled();
        });

        it("creates the entry for an employee hired after the payroll", async () => {
            const { repository, service } = makeService();
            repository.findEntry.mockResolvedValue(null);

            await service.addApprovedTime(COMPANY_ID, time, tx);

            expect(repository.createEntry).toHaveBeenCalledWith(
                {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    payrollId: PAYROLL_ID,
                    currency: "UAH",
                    // 20000 / 100 working hours
                    hourlyRate: D(200),
                    totalAmount: D(0),
                },
                tx,
            );
        });

        it("does nothing when no active payroll covers the start", async () => {
            const { repository, service } = makeService();
            repository.findActivePayrollAt.mockResolvedValue(null);

            await expect(service.addApprovedTime(COMPANY_ID, time, tx)).resolves.toBe(false);
            expect(repository.createLine).not.toHaveBeenCalled();
            expect(repository.updateTotal).not.toHaveBeenCalled();
        });
    });

    describe("adjustments", () => {
        const adjustment = {
            id: "adj-1",
            employeeId: EMPLOYEE_ID,
            currency: "UAH" as const,
            createdAt: at("12:00"),
        };

        it("links an adjustment to the employee entry and recalculates the total", async () => {
            const { repository, service } = makeService();
            repository.getTotalsInput.mockResolvedValue({
                lineAmounts: [D(1000)],
                adjustments: [{ type: "DEDUCTION", amount: D(250) }],
            });

            await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).resolves.toBe(
                PAYROLL_ID,
            );
            expect(repository.linkAdjustment).toHaveBeenCalledWith(
                COMPANY_ID,
                "adj-1",
                ENTRY_ID,
                tx,
            );
            expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(750), tx);
        });

        it("returns null when no payroll covers the creation time", async () => {
            const { repository, service } = makeService();
            repository.findActivePayrollAt.mockResolvedValue(null);

            await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).resolves.toBeNull();
            expect(repository.linkAdjustment).not.toHaveBeenCalled();
        });

        it("rejects an adjustment in another currency than the payroll entry", async () => {
            const { repository, service } = makeService();

            await expect(
                service.linkAdjustment(COMPANY_ID, { ...adjustment, currency: "USD" }, tx),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH,
            });
            expect(repository.linkAdjustment).not.toHaveBeenCalled();
        });

        it("unlinks an adjustment and recalculates its entry", async () => {
            const { repository, service } = makeService();
            repository.findAdjustmentLink.mockResolvedValue({
                id: "link-1",
                payrollEntryId: ENTRY_ID,
            });

            await service.unlinkAdjustment(COMPANY_ID, "adj-1", tx);

            expect(repository.deleteAdjustmentLink).toHaveBeenCalledWith("link-1", tx);
            expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(0), tx);
        });

        it("ignores unlinking an adjustment that was never linked", async () => {
            const { repository, service } = makeService();
            repository.findAdjustmentLink.mockResolvedValue(null);

            await service.unlinkAdjustment(COMPANY_ID, "adj-1", tx);

            expect(repository.updateTotal).not.toHaveBeenCalled();
        });
    });

    describe("createForPayroll", () => {
        it("creates entries for active employees with rates from salary / working hours", async () => {
            const { repository, service } = makeService();
            repository.listActiveEmployeeSalaries.mockResolvedValue([
                { id: "e1", compensation: { salary: D(30000), currency: "USD" } },
                { id: "e2", compensation: null },
            ]);

            await service.createForPayroll(COMPANY_ID, payroll, tx);

            expect(repository.createEntries).toHaveBeenCalledWith(
                [
                    expect.objectContaining({
                        employeeId: "e1",
                        currency: "USD",
                        hourlyRate: D(300),
                    }),
                    expect.objectContaining({
                        employeeId: "e2",
                        currency: "UAH",
                        hourlyRate: D(0),
                    }),
                ],
                tx,
            );
        });

        it("pulls in approved time and unlinked adjustments of the period", async () => {
            const { repository, service } = makeService();
            repository.listApprovedTime.mockResolvedValue([time]);
            repository.listUnlinkedAdjustments.mockResolvedValue([
                { id: "adj-1", employeeId: EMPLOYEE_ID, currency: "UAH", createdAt: at("12:00") },
                { id: "adj-2", employeeId: EMPLOYEE_ID, currency: "EUR", createdAt: at("13:00") },
            ]);

            await service.createForPayroll(COMPANY_ID, payroll, tx);

            expect(repository.listApprovedTime).toHaveBeenCalledWith(
                COMPANY_ID,
                payroll.periodStart,
                payroll.periodEnd,
                tx,
            );
            expect(repository.createLine).toHaveBeenCalled();
            expect(repository.linkAdjustment).toHaveBeenCalledTimes(1);
            expect(repository.linkAdjustment).toHaveBeenCalledWith(
                COMPANY_ID,
                "adj-1",
                ENTRY_ID,
                tx,
            );
            // Both changes touch one entry: one recalculation.
            expect(repository.updateTotal).toHaveBeenCalledTimes(1);
        });
    });

    it("recalculates rates and line amounts after a period change", async () => {
        const { repository, service } = makeService();
        repository.listEntriesWithLines.mockResolvedValue([
            {
                id: ENTRY_ID,
                employeeId: EMPLOYEE_ID,
                lines: [{ id: "line-1", hours: D(10), multiplier: D(2) }],
            },
        ]);

        await service.recalculateForPeriod(COMPANY_ID, { ...payroll, workingHours: 80 }, tx);

        expect(repository.updateEntryRate).toHaveBeenCalledWith(ENTRY_ID, D(250), tx);
        expect(repository.updateLineRate).toHaveBeenCalledWith(
            "line-1",
            { hourlyRate: D(250), amount: D(5000) },
            tx,
        );
        expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(0), tx);
    });

    it("returns 404 for an entry of another company", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, ENTRY_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
        expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID);
    });
});
