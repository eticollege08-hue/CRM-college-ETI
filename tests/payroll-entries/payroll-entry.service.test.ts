import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_ENTRY_MESSAGES } from "../../src/modules/payroll-entries/payroll-entry.constants.js";
import {
    PayrollEntryService,
    calculateHourlyRate,
    calculateTimeAmount,
    calculateTotal,
    minutesToHours,
    groupTimesByType,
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
    workDate: new Date("2026-11-27T00:00:00.000Z"),
    minutes: 150,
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
        isTimeCounted: vi.fn().mockResolvedValue(false),
        createTime: vi.fn(),
        updateTimeAmount: vi.fn(),
        listCountedLeaveDates: vi.fn().mockResolvedValue([]),
        createLeave: vi.fn(),
        listLeaveDays: vi.fn().mockResolvedValue([]),
        deleteLeaveDays: vi.fn(),
        updateLeaveAmount: vi.fn(),
        listApprovedTime: vi.fn().mockResolvedValue([]),
        listUnlinkedAdjustments: vi.fn().mockResolvedValue([]),
        linkAdjustment: vi.fn(),
        findAdjustmentLink: vi.fn(),
        deleteAdjustmentLink: vi.fn(),
        getTotalsInput: vi.fn().mockResolvedValue({ timeAmounts: [], adjustments: [] }),
        updateTotal: vi.fn(),
        listEntriesWithTimes: vi.fn().mockResolvedValue([]),
        listOpenEntriesForEmployee: vi.fn().mockResolvedValue([]),
        updateEntryRate: vi.fn(),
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

    it("time amount = minutes / 60 × multiplier × rate, rounded once to 2 decimals", () => {
        expect(calculateTimeAmount(150, D("1.5"), D("178.5714")).toString()).toBe("669.64");
        // 7 min × 1 × 100 / 60 = 11.666…, not 0.12 h × 100.
        expect(calculateTimeAmount(7, D(1), D(100)).toString()).toBe("11.67");
    });

    it("total = counted times + bonuses − deductions", () => {
        const total = calculateTotal(
            [D("1000.10"), D("200")],
            [
                { type: "BONUS", amount: D(500) },
                { type: "DEDUCTION", amount: D("100.10") },
            ],
        );

        expect(total.toString()).toBe("1600");
    });

    it("shows minutes as hours with 2 decimals", () => {
        expect(minutesToHours(150)).toBe(2.5);
        expect(minutesToHours(437)).toBe(7.28);
    });
});

describe("PayrollEntryService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    describe("addApprovedTime", () => {
        it("counts the entry once with its own hours, type snapshot and amount", async () => {
            const { repository, service } = makeService();
            repository.getTotalsInput.mockResolvedValue({
                timeAmounts: [D("750.00")],
                adjustments: [],
            });

            await expect(service.addApprovedTime(COMPANY_ID, time, tx)).resolves.toBe(true);

            // The Kyiv start of the work day decides the payroll.
            expect(repository.findActivePayrollAt).toHaveBeenCalledWith(
                COMPANY_ID,
                new Date("2026-11-26T22:00:00.000Z"),
                tx,
            );
            expect(repository.isTimeCounted).toHaveBeenCalledWith(TIME_ID, tx);
            expect(repository.createTime).toHaveBeenCalledWith(
                {
                    timeEntryId: TIME_ID,
                    payrollEntryId: ENTRY_ID,
                    timeTypeId: TYPE_ID,
                    companyId: COMPANY_ID,
                    typeName: "Overtime",
                    multiplier: D("1.50"),
                    minutes: 150,
                    // 2.5 h × 1.5 × 200
                    amount: D("750"),
                },
                tx,
            );
            expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D("750"), tx);
        });

        it("does not count an entry twice", async () => {
            const { repository, service } = makeService();
            repository.isTimeCounted.mockResolvedValue(true);

            await service.addApprovedTime(COMPANY_ID, time, tx);

            expect(repository.createTime).not.toHaveBeenCalled();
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
            expect(repository.createTime).not.toHaveBeenCalled();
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
                timeAmounts: [D(1000)],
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
            expect(repository.createTime).toHaveBeenCalledWith(
                expect.objectContaining({ timeEntryId: TIME_ID, payrollEntryId: ENTRY_ID }),
                tx,
            );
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

    it("recalculates rates and counted time amounts after a period change", async () => {
        const { repository, service } = makeService();
        repository.listEntriesWithTimes.mockResolvedValue([
            {
                id: ENTRY_ID,
                employeeId: EMPLOYEE_ID,
                times: [{ timeEntryId: TIME_ID, minutes: 600, multiplier: D(2) }],
                leaves: [
                    {
                        leaveRequestId: "leave-1",
                        leaveDate: new Date("2026-11-20T00:00:00.000Z"),
                        minutes: 480,
                        payMultiplier: D("0.8"),
                    },
                ],
            },
        ]);

        await service.recalculateForPeriod(COMPANY_ID, { ...payroll, workingHours: 80 }, tx);

        expect(repository.updateEntryRate).toHaveBeenCalledWith(
            ENTRY_ID,
            { hourlyRate: D(250) },
            tx,
        );
        expect(repository.updateTimeAmount).toHaveBeenCalledWith(TIME_ID, D(5000), tx);
        // 8 h × 0.8 × 250
        expect(repository.updateLeaveAmount).toHaveBeenCalledWith(
            { leaveRequestId: "leave-1", leaveDate: new Date("2026-11-20T00:00:00.000Z") },
            D(1600),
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
            times: [
                {
                    timeTypeId: TYPE_ID,
                    typeName: "Work",
                    minutes: 90,
                    multiplier: D("1.5"),
                    amount: D("450.00"),
                    timeEntry: {
                        id: TIME_ID,
                        workDate: new Date("2026-11-26T00:00:00.000Z"),
                        projectId: "project-1",
                    },
                },
                {
                    timeTypeId: TYPE_ID,
                    typeName: "Work",
                    minutes: 60,
                    multiplier: D("1.5"),
                    amount: D("300.00"),
                    timeEntry: {
                        id: "time-9",
                        workDate: new Date("2026-11-27T00:00:00.000Z"),
                        projectId: "project-1",
                    },
                },
            ],
            leaves: [
                {
                    leaveRequestId: "leave-1",
                    leaveDate: new Date("2026-11-23T00:00:00.000Z"),
                    timeTypeId: "leave-type",
                    typeName: "Paid Time Off",
                    minutes: 480,
                    payMultiplier: D(1),
                    amount: D("1600.00"),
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
                // Grouped by type from the counted entries.
                lines: [
                    {
                        timeTypeId: TYPE_ID,
                        typeName: "Work",
                        hours: 2.5,
                        multiplier: 1.5,
                        hourlyRate: 200,
                        amount: 750,
                        timeEntries: [
                            { id: TIME_ID, minutes: 90, hours: 1.5, amount: 450 },
                            { id: "time-9", minutes: 60, hours: 1, amount: 300 },
                        ],
                    },
                ],
                leaveLines: [
                    {
                        timeTypeId: "leave-type",
                        typeName: "Paid Time Off",
                        payMultiplier: 1,
                        hourlyRate: 200,
                        days: 1,
                        hours: 8,
                        amount: 1600,
                        leaveDays: [
                            { leaveRequestId: "leave-1", leaveDate: "2026-11-23", amount: 1600 },
                        ],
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
                { ...details, times: undefined, adjustments: undefined },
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
            times: [{ timeEntryId: TIME_ID, minutes: 600, multiplier: D("1.5") }],
            leaves: [],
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

    it("re-rates the whole open entry: rate, time amounts and total", async () => {
        const { repository, service } = makeService();
        repository.listOpenEntriesForEmployee.mockResolvedValue([openEntry()]);
        repository.getTotalsInput.mockResolvedValue({ timeAmounts: [D(3000)], adjustments: [] });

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
        expect(repository.updateTimeAmount).toHaveBeenCalledWith(TIME_ID, D(3000), tx);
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
        workDate: new Date("2026-11-20T00:00:00.000Z"),
        minutes: 60,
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
            expect(repository.createTime).not.toHaveBeenCalled();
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

        await expect(service.isPeriodOpen(COMPANY_ID, adjustment.effectiveAt, tx)).resolves.toBe(
            false,
        );
        await expect(service.isPeriodOpen(COMPANY_ID, adjustment.effectiveAt, tx)).resolves.toBe(
            true,
        );
        await expect(service.isPeriodOpen(COMPANY_ID, adjustment.effectiveAt, tx)).resolves.toBe(
            true,
        );
    });
});

describe("groupTimesByType", () => {
    const counted = (
        typeId: string,
        name: string,
        minutes: number,
        amount: string,
        id: string,
    ) => ({
        timeTypeId: typeId,
        typeName: name,
        minutes,
        multiplier: D(typeId === "t2" ? 2 : 1),
        amount: D(amount),
        timeEntry: { id, workDate: new Date("2026-11-27T00:00:00.000Z"), projectId: "p" },
    });

    it("sums hours and amounts per type and keeps each entry", () => {
        const groups = groupTimesByType(
            [
                counted("t1", "Робота", 240, "800", "a"),
                counted("t2", "Понаднормові", 120, "800", "b"),
                counted("t1", "Робота", 210, "700", "c"),
            ],
            D(200),
        );

        expect(groups).toEqual([
            expect.objectContaining({
                timeTypeId: "t2",
                typeName: "Понаднормові",
                hours: 2,
                amount: 800,
                multiplier: 2,
                hourlyRate: 200,
                timeEntries: [expect.objectContaining({ id: "b", hours: 2, amount: 800 })],
            }),
            expect.objectContaining({
                timeTypeId: "t1",
                typeName: "Робота",
                minutes: 450,
                hours: 7.5,
                amount: 1500,
                timeEntries: [
                    expect.objectContaining({ id: "a", hours: 4 }),
                    expect.objectContaining({ id: "c", hours: 3.5 }),
                ],
            }),
        ]);
    });

    it("returns no lines when nothing is counted yet", () => {
        expect(groupTimesByType([], D(200))).toEqual([]);
    });
});

describe("PayrollEntryService paid leave", () => {
    const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
    const leave = {
        leaveRequestId: "leave-1",
        employeeId: EMPLOYEE_ID,
        timeTypeId: "leave-type",
        typeName: "Paid Time Off",
        payMultiplier: D("0.8"),
        days: [day("2026-11-26"), day("2026-11-27")],
    };

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("counts each not yet counted day as 8 h × multiplier × rate in the payroll of the day", async () => {
        const { repository, service } = makeService();
        repository.listCountedLeaveDates.mockResolvedValue([day("2026-11-26")]);

        await service.addPaidLeave(COMPANY_ID, leave, tx);

        // Only Nov 27 is new; its Kyiv midnight decides the payroll.
        expect(repository.findActivePayrollAt).toHaveBeenCalledTimes(1);
        expect(repository.findActivePayrollAt).toHaveBeenCalledWith(
            COMPANY_ID,
            new Date("2026-11-26T22:00:00.000Z"),
            tx,
        );
        expect(repository.createLeave).toHaveBeenCalledWith(
            {
                leaveRequestId: "leave-1",
                leaveDate: day("2026-11-27"),
                payrollEntryId: ENTRY_ID,
                timeTypeId: "leave-type",
                companyId: COMPANY_ID,
                typeName: "Paid Time Off",
                payMultiplier: D("0.8"),
                minutes: 480,
                // 8 h × 0.8 × 200
                amount: D(1280),
            },
            tx,
        );
        expect(repository.updateTotal).toHaveBeenCalledTimes(1);
    });

    it.each(["CLOSED", "PAID"] as const)("refuses paid leave in a %s payroll", async (status) => {
        const { repository, service } = makeService();
        repository.findActivePayrollAt.mockResolvedValue({ ...payroll, status });

        await expect(service.addPaidLeave(COMPANY_ID, leave, tx)).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
        });
        expect(repository.createLeave).not.toHaveBeenCalled();
    });

    it("refuses a day no payroll covers", async () => {
        const { repository, service } = makeService();
        repository.findActivePayrollAt.mockResolvedValue(null);

        await expect(service.addPaidLeave(COMPANY_ID, leave, tx)).rejects.toMatchObject({
            message: PAYROLL_ENTRY_MESSAGES.NO_PAYROLL,
        });
    });

    it("removes the request's days and recalculates each touched entry once", async () => {
        const { repository, service } = makeService();
        const open = { payrollEntryId: ENTRY_ID, payrollEntry: { payroll: { status: "OPEN" } } };
        repository.listLeaveDays.mockResolvedValue([open, open]);

        await service.removePaidLeave(COMPANY_ID, "leave-1", tx);

        expect(repository.deleteLeaveDays).toHaveBeenCalledWith(COMPANY_ID, "leave-1", tx);
        expect(repository.updateTotal).toHaveBeenCalledTimes(1);
    });

    it("refuses to remove days from a closed payroll", async () => {
        const { repository, service } = makeService();
        repository.listLeaveDays.mockResolvedValue([
            { payrollEntryId: ENTRY_ID, payrollEntry: { payroll: { status: "CLOSED" } } },
        ]);

        await expect(service.removePaidLeave(COMPANY_ID, "leave-1", tx)).rejects.toMatchObject({
            message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
        });
        expect(repository.deleteLeaveDays).not.toHaveBeenCalled();
    });
});
