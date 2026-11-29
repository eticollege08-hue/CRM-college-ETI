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

import type { Role } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { PayrollEntryRepository } from "../../src/modules/payroll-entries/payroll-entry.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const D = (value: number | string) => new Prisma.Decimal(value);
const COMPANY_ID = "company-1";
const PAYROLL_ID = "payroll-1";
const ENTRY_ID = "entry-1";
const EMPLOYEE_ID = "employee-1";
const TYPE_ID = "type-1";
const tx = {} as Prisma.TransactionClient;
const viewer = (role: Role) => ({ userId: "user-1", role, companyId: COMPANY_ID });
const at = (time: string) => new Date(`2026-11-20T${time}:00.000Z`);

const payroll = {
    id: PAYROLL_ID,
    periodStart: new Date("2026-11-16T00:00:00.000Z"),
    periodEnd: new Date("2026-12-01T00:00:00.000Z"),
    workingHours: 100,
    status: "OPEN" as const,
};
const entry = { id: ENTRY_ID, currency: "UAH" as const, hourlyRate: D("200.0000") };
const TIME_ID = "time-1";
const time = {
    id: TIME_ID,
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
        listPeriodEmployeeSalaries: vi.fn().mockResolvedValue([]),
        getEmployeeSalary: vi.fn().mockResolvedValue({ salary: D(20000), currency: "UAH" }),
        createEntries: vi.fn(),
        findEntry: vi.fn().mockResolvedValue(entry),
        createEntry: vi.fn().mockResolvedValue(entry),
        getTimeType: vi.fn().mockResolvedValue({ name: "Overtime", multiplier: D("1.50") }),
        findLine: vi.fn().mockResolvedValue(null),
        createLine: vi.fn().mockResolvedValue({ id: "line-new" }),
        findTimeLink: vi.fn().mockResolvedValue(null),
        createTimeLink: vi.fn(),
        updateLine: vi.fn(),
        listApprovedTime: vi.fn().mockResolvedValue([]),
        listUnlinkedAdjustments: vi.fn().mockResolvedValue([]),
        linkAdjustment: vi.fn(),
        findAdjustmentLink: vi.fn(),
        deleteAdjustmentLink: vi.fn(),
        getTotalsInput: vi.fn().mockResolvedValue({ lineAmounts: [], adjustments: [] }),
        updateTotal: vi.fn(),
        listEntriesWithLines: vi.fn().mockResolvedValue([]),
        listOpenEntriesForEmployee: vi.fn().mockResolvedValue([]),
        updateEntryRate: vi.fn(),
        updateLineRate: vi.fn(),
        hasLinkedData: vi.fn(),
        deleteEntries: vi.fn(),
        hasNonRejectedPayments: vi.fn(),
        hasPendingTime: vi.fn(),
        listEntryPaidAmounts: vi.fn(),
    };
    const personalData = {
        mayAccess: vi.fn().mockResolvedValue(true),
        getSalaryViewScope: vi.fn().mockResolvedValue({ all: true }),
    };
    const service = new PayrollEntryService(
        repository as unknown as PayrollEntryRepository,
        personalData as unknown as EmployeePersonalDataService,
    );

    return { repository, personalData, service };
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

        it("records which line counted the entry and how many hours it added", async () => {
            const { repository, service } = makeService();

            await service.addApprovedTime(COMPANY_ID, time, tx);

            expect(repository.findTimeLink).toHaveBeenCalledWith(TIME_ID, tx);
            expect(repository.createTimeLink).toHaveBeenCalledWith(
                {
                    timeEntryId: TIME_ID,
                    lineId: "line-new",
                    companyId: COMPANY_ID,
                    hours: D("2.5"),
                },
                tx,
            );
        });

        it("does not count an entry that is already linked to a line", async () => {
            const { repository, service } = makeService();
            repository.findTimeLink.mockResolvedValue({ lineId: "line-1" });

            await service.addApprovedTime(COMPANY_ID, time, tx);

            expect(repository.createLine).not.toHaveBeenCalled();
            expect(repository.updateLine).not.toHaveBeenCalled();
            expect(repository.createTimeLink).not.toHaveBeenCalled();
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
            expect(repository.createTimeLink).toHaveBeenCalledWith(
                { timeEntryId: TIME_ID, lineId: "line-1", companyId: COMPANY_ID, hours: D("2.5") },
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
            effectiveAt: at("12:00"),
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
                payrollEntry: { payroll: { status: "OPEN" } },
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
            repository.listPeriodEmployeeSalaries.mockResolvedValue([
                { id: "e1", compensation: { salary: D(30000), currency: "USD" } },
                { id: "e2", compensation: null },
            ]);

            await service.createForPayroll(COMPANY_ID, payroll, tx);

            expect(repository.listPeriodEmployeeSalaries).toHaveBeenCalledWith(
                COMPANY_ID,
                payroll.periodStart,
                tx,
            );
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
                { id: "adj-1", employeeId: EMPLOYEE_ID, currency: "UAH", effectiveAt: at("12:00") },
                { id: "adj-2", employeeId: EMPLOYEE_ID, currency: "EUR", effectiveAt: at("13:00") },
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

        expect(repository.updateEntryRate).toHaveBeenCalledWith(
            ENTRY_ID,
            { hourlyRate: D(250) },
            tx,
        );
        expect(repository.updateLineRate).toHaveBeenCalledWith(
            "line-1",
            { hourlyRate: D(250), amount: D(5000) },
            tx,
        );
        expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(0), tx);
    });

    it("returns 404 for an entry of another company", async () => {
        const { repository, personalData, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getById(viewer("OWNER"), ENTRY_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
        expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID);
        expect(personalData.mayAccess).not.toHaveBeenCalled();
    });

    describe("read access", () => {
        const details = {
            id: ENTRY_ID,
            employeeId: EMPLOYEE_ID,
            payrollId: PAYROLL_ID,
            totalAmount: D("750.00"),
            currency: "UAH" as const,
            hourlyRate: D("200.0000"),
            createdAt: at("09:00"),
            updatedAt: at("09:00"),
            lines: [
                {
                    id: "line-1",
                    timeTypeId: TYPE_ID,
                    typeName: "Work",
                    hours: D("2.5"),
                    multiplier: D("1.5"),
                    hourlyRate: D("200.0000"),
                    amount: D("750.00"),
                    timeEntries: [
                        {
                            hours: D("2.5"),
                            timeEntry: {
                                id: TIME_ID,
                                title: "Release",
                                startedAt: at("09:00"),
                                endedAt: at("11:30"),
                            },
                        },
                    ],
                },
            ],
            adjustments: [
                {
                    adjustment: {
                        id: "adj-1",
                        type: "BONUS" as const,
                        amount: D(100),
                        currency: "UAH" as const,
                        reason: "Release",
                    },
                },
            ],
        };

        it("returns an entry with numbers when the salary rule allows it", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(details);

            const result = await service.getById(viewer("WORKER"), ENTRY_ID);

            expect(personalData.mayAccess).toHaveBeenCalledWith(
                viewer("WORKER"),
                { id: EMPLOYEE_ID, companyId: COMPANY_ID },
                "salary",
                "view",
            );
            expect(result).toMatchObject({
                totalAmount: 750,
                hourlyRate: 200,
                lines: [
                    {
                        hours: 2.5,
                        multiplier: 1.5,
                        hourlyRate: 200,
                        amount: 750,
                        timeEntries: [{ id: TIME_ID, title: "Release", hours: 2.5 }],
                    },
                ],
                adjustments: [{ id: "adj-1", type: "BONUS", amount: 100 }],
            });
        });

        it("hides an entry the salary rule denies", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(details);
            personalData.mayAccess.mockResolvedValue(false);

            await expect(service.getById(viewer("WORKER"), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYROLL_ENTRY_MESSAGES.NOT_FOUND,
            });
        });

        it("lists only entries in the viewer's scope", async () => {
            const { repository, personalData, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue({
                all: false,
                employeeId: EMPLOYEE_ID,
                includeSubordinates: true,
            });
            repository.listByPayroll.mockResolvedValue([
                { ...details, lines: undefined, adjustments: undefined },
            ]);

            const result = await service.listByPayroll(viewer("MANAGER"), PAYROLL_ID);

            expect(repository.listByPayroll).toHaveBeenCalledWith(COMPANY_ID, PAYROLL_ID, {
                OR: [{ id: EMPLOYEE_ID }, { managers: { some: { employeeId: EMPLOYEE_ID } } }],
            });
            expect(result[0]).toMatchObject({ totalAmount: 750, hourlyRate: 200 });
        });

        it("lists the whole payroll for company-wide access", async () => {
            const { repository, service } = makeService();
            repository.listByPayroll.mockResolvedValue([]);

            await service.listByPayroll(viewer("HR"), PAYROLL_ID);

            expect(repository.listByPayroll).toHaveBeenCalledWith(COMPANY_ID, PAYROLL_ID, {});
        });

        it("responds 404 to a list without an employee in the JWT company", async () => {
            const { repository, personalData, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue(null);

            await expect(service.listByPayroll(viewer("WORKER"), PAYROLL_ID)).rejects.toMatchObject(
                { status: HttpStatus.NOT_FOUND },
            );
            expect(repository.listByPayroll).not.toHaveBeenCalled();
        });
    });
});

describe("PayrollEntryService.applySalaryChange", () => {
    const NOW = new Date("2026-11-29T12:00:00.000Z");

    function openEntry(overrides: { currency?: "UAH" | "USD"; adjustments?: number } = {}) {
        return {
            id: ENTRY_ID,
            currency: overrides.currency ?? "UAH",
            payroll: { workingHours: 160 },
            lines: [{ id: "line-1", hours: D(10), multiplier: D("1.5") }],
            _count: { adjustments: overrides.adjustments ?? 0 },
        };
    }

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("looks only at open entries of current and future payrolls", async () => {
        const { repository, service } = makeService();

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(32000), currency: "UAH" },
            tx,
            NOW,
        );

        expect(repository.listOpenEntriesForEmployee).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            NOW,
            tx,
        );
    });

    it("re-rates the whole open entry: rate, line amounts and total", async () => {
        const { repository, service } = makeService();
        repository.listOpenEntriesForEmployee.mockResolvedValue([openEntry()]);
        repository.getTotalsInput.mockResolvedValue({ lineAmounts: [D(3000)], adjustments: [] });

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(32000), currency: "UAH" },
            tx,
            NOW,
        );

        // 32000 / 160 = 200; 10 h × 1.5 × 200 = 3000
        expect(repository.updateEntryRate).toHaveBeenCalledWith(
            ENTRY_ID,
            { hourlyRate: D(200) },
            tx,
        );
        expect(repository.updateLineRate).toHaveBeenCalledWith(
            "line-1",
            { hourlyRate: D(200), amount: D(3000) },
            tx,
        );
        expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(3000), tx);
    });

    it("switches the entry currency when nothing linked depends on the old one", async () => {
        const { repository, service } = makeService();
        repository.listOpenEntriesForEmployee.mockResolvedValue([openEntry({ currency: "UAH" })]);

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(1600), currency: "USD" },
            tx,
            NOW,
        );

        expect(repository.updateEntryRate).toHaveBeenCalledWith(
            ENTRY_ID,
            { hourlyRate: D(10), currency: "USD" },
            tx,
        );
    });

    it("keeps an entry whose linked adjustments are in the old currency", async () => {
        const { repository, service } = makeService();
        repository.listOpenEntriesForEmployee.mockResolvedValue([
            openEntry({ currency: "UAH", adjustments: 1 }),
        ]);

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(1600), currency: "USD" },
            tx,
            NOW,
        );

        expect(repository.updateEntryRate).not.toHaveBeenCalled();
        expect(repository.updateTotal).not.toHaveBeenCalled();
    });

    it("uses the default currency when compensation has none", async () => {
        const { repository, service } = makeService();
        repository.listOpenEntriesForEmployee.mockResolvedValue([
            openEntry({ currency: "UAH", adjustments: 1 }),
        ]);

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(16000), currency: null },
            tx,
            NOW,
        );

        // UAH fallback equals the entry currency, so the entry is re-rated.
        expect(repository.updateEntryRate).toHaveBeenCalledWith(
            ENTRY_ID,
            { hourlyRate: D(100) },
            tx,
        );
    });

    it("does nothing when every entry is frozen by approved or paid payments", async () => {
        const { repository, service } = makeService();

        await service.applySalaryChange(
            COMPANY_ID,
            EMPLOYEE_ID,
            { salary: D(32000), currency: "UAH" },
            tx,
            NOW,
        );

        expect(repository.updateEntryRate).not.toHaveBeenCalled();
    });
});

describe("PayrollEntryService with a closed payroll", () => {
    const time = {
        id: "time-2",
        employeeId: EMPLOYEE_ID,
        typeId: TYPE_ID,
        startedAt: new Date("2026-11-20T09:00:00.000Z"),
        endedAt: new Date("2026-11-20T10:00:00.000Z"),
    };
    const adjustment = {
        id: "adj-1",
        employeeId: EMPLOYEE_ID,
        currency: "UAH" as const,
        effectiveAt: new Date("2026-11-20T12:00:00.000Z"),
    };

    afterEach(() => {
        vi.clearAllMocks();
    });

    it.each(["CLOSED", "PAID"] as const)(
        "rejects approved hours into a %s payroll",
        async (status) => {
            const { repository, service } = makeService();
            repository.findActivePayrollAt.mockResolvedValue({ ...payroll, status });

            await expect(service.addApprovedTime(COMPANY_ID, time, tx)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
            });
            expect(repository.createLine).not.toHaveBeenCalled();
            expect(repository.updateTotal).not.toHaveBeenCalled();
        },
    );

    it("rejects linking an adjustment to a closed payroll", async () => {
        const { repository, service } = makeService();
        repository.findActivePayrollAt.mockResolvedValue({ ...payroll, status: "CLOSED" });

        await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).rejects.toMatchObject({
            message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
        });
        expect(repository.linkAdjustment).not.toHaveBeenCalled();
    });

    it("rejects unlinking an adjustment from a closed payroll", async () => {
        const { repository, service } = makeService();
        repository.findAdjustmentLink.mockResolvedValue({
            id: "link-1",
            payrollEntryId: ENTRY_ID,
            payrollEntry: { payroll: { status: "CLOSED" } },
        });

        await expect(service.unlinkAdjustment(COMPANY_ID, "adj-1", tx)).rejects.toMatchObject({
            message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
        });
        expect(repository.deleteAdjustmentLink).not.toHaveBeenCalled();
    });

    it("treats a payroll as fully paid when PAID payments cover every entry", async () => {
        const { repository, service } = makeService();
        repository.listEntryPaidAmounts.mockResolvedValue([
            { totalAmount: D(1000), payments: [{ amount: D(600) }, { amount: D(400) }] },
            { totalAmount: D(0), payments: [] },
        ]);

        await expect(service.isFullyPaid(COMPANY_ID, PAYROLL_ID, tx)).resolves.toBe(true);
    });

    it("is not fully paid while any entry still has money owed", async () => {
        const { repository, service } = makeService();
        repository.listEntryPaidAmounts.mockResolvedValue([
            { totalAmount: D(1000), payments: [{ amount: D("999.99") }] },
        ]);

        await expect(service.isFullyPaid(COMPANY_ID, PAYROLL_ID, tx)).resolves.toBe(false);
    });

    it("requires PAID payments to equal the total, so an entry owing a negative total needs none", async () => {
        const { repository, service } = makeService();
        repository.listEntryPaidAmounts.mockResolvedValue([{ totalAmount: D(-50), payments: [] }]);

        await expect(service.isFullyPaid(COMPANY_ID, PAYROLL_ID, tx)).resolves.toBe(true);
    });

    it("reports the period of a CLOSED payroll as not open", async () => {
        const { repository, service } = makeService();
        repository.findActivePayrollAt.mockResolvedValueOnce({ ...payroll, status: "CLOSED" });
        repository.findActivePayrollAt.mockResolvedValueOnce(null);
        repository.findActivePayrollAt.mockResolvedValueOnce(payroll);

        await expect(service.isPeriodOpen(COMPANY_ID, time.startedAt, tx)).resolves.toBe(false);
        await expect(service.isPeriodOpen(COMPANY_ID, time.startedAt, tx)).resolves.toBe(true);
        await expect(service.isPeriodOpen(COMPANY_ID, time.startedAt, tx)).resolves.toBe(true);
    });
});
