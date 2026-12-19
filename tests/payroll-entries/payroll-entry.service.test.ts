import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYROLL_ENTRY_MESSAGES } from "../../src/modules/payroll-entries/payroll-entry.constants.js";
import {
    calculateHourlyRate,
    calculateRowAmount,
    calculateTotal,
    groupTimesByType,
    monthCurrency,
    PayrollEntryService,
    salaryOn,
    summarizePayments,
} from "../../src/modules/payroll-entries/payroll-entry.service.js";

import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { PayrollEntryRepository } from "../../src/modules/payroll-entries/payroll-entry.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const EMPLOYEE_ID = "employee-1";
const ENTRY_ID = "entry-1";
const D = (value: string | number) => new Prisma.Decimal(value);
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

const november = {
    id: "payroll-1",
    periodStart: date("2026-11-01"),
    periodEnd: date("2026-12-01"),
    workingHours: 168,
};

const salary = (amount: number, effectiveFrom: string, currency: "UAH" | "USD" = "UAH") => ({
    employeeId: EMPLOYEE_ID,
    amount: D(amount),
    currency,
    effectiveFrom: date(effectiveFrom),
});

function timeRow(id: string, workDate: string, minutes = 480) {
    return {
        id,
        employeeId: EMPLOYEE_ID,
        typeId: "type-1",
        minutes,
        workDay: { workDate: date(workDate) },
        type: { multiplier: D("1.5"), timeType: { name: "Overtime" } },
    };
}

function makeService() {
    const tx = { tx: true };
    const repository = {
        getPayroll: vi.fn().mockResolvedValue(november),
        lockMonthShared: vi.fn().mockResolvedValue({ ...november, status: "OPEN" }),
        listMonthEmployees: vi.fn().mockResolvedValue([EMPLOYEE_ID, "employee-2"]),
        listSalaries: vi.fn().mockResolvedValue([salary(16800, "2026-01-01")]),
        createEntries: vi.fn(),
        findEntry: vi.fn().mockResolvedValue({ id: ENTRY_ID, currency: "UAH" }),
        createEntry: vi.fn().mockResolvedValue({ id: "new-entry", currency: "UAH" }),
        listUncountedApprovedTime: vi.fn().mockResolvedValue([]),
        listDayTime: vi.fn().mockResolvedValue([]),
        createTime: vi.fn(),
        listPaidLeaveInMonth: vi.fn().mockResolvedValue([]),
        listCountedLeaveDates: vi.fn().mockResolvedValue([]),
        createLeave: vi.fn(),
        listLeaveDays: vi.fn().mockResolvedValue([]),
        deleteLeaveDays: vi.fn(),
        listUnlinkedAdjustments: vi.fn().mockResolvedValue([]),
        linkAdjustment: vi.fn(),
        findAdjustmentLink: vi.fn(),
        deleteAdjustmentLink: vi.fn(),
        getTotalsInput: vi.fn().mockResolvedValue({ rowAmounts: [], adjustments: [] }),
        updateTotal: vi.fn(),
        listOpenEntriesInRange: vi.fn().mockResolvedValue([]),
        updateEntryCurrency: vi.fn(),
        updateTimeRate: vi.fn(),
        updateLeaveRate: vi.fn(),
        listEntryPaidAmounts: vi.fn().mockResolvedValue([]),
    };
    const service = new PayrollEntryService(
        repository as unknown as PayrollEntryRepository,
        {} as EmployeePersonalDataService,
    );

    return { service, repository, tx: tx as never };
}

afterEach(() => {
    vi.clearAllMocks();
});

describe("payroll money rules", () => {
    it("keeps the hourly rate with 6 decimals, rounded half up", () => {
        expect(calculateHourlyRate(D(10000), 168).toString()).toBe("59.52381");
        expect(calculateHourlyRate(D(1), 3).toString()).toBe("0.333333");
        expect(calculateHourlyRate(D(2), 3).toString()).toBe("0.666667");
        expect(calculateHourlyRate(null, 168).toString()).toBe("0");
        expect(calculateHourlyRate(D(1000), 0).toString()).toBe("0");
    });

    it("rounds each row half up to kopecks once", () => {
        // 30 min × 1 × 0.01 = 0.005 → 0.01
        expect(calculateRowAmount(30, D(1), D("0.01")).toString()).toBe("0.01");
        // 437 min × 1.5 × 59.52381 = 650.297…
        expect(calculateRowAmount(437, D("1.5"), D("59.52381")).toString()).toBe("650.3");
    });

    it("sums rows and adjustments exactly", () => {
        expect(
            calculateTotal(
                [D("0.01"), D("0.02")],
                [
                    { type: "BONUS", amount: D("10.5") },
                    { type: "DEDUCTION", amount: D("0.53") },
                ],
            ).toString(),
        ).toBe("10");
    });

    it("picks the salary in force on a day and the currency of a month", () => {
        const versions = [salary(1000, "2026-01-01"), salary(2000, "2026-11-16")];

        expect(salaryOn(versions, date("2026-11-15"))?.amount.toString()).toBe("1000");
        expect(salaryOn(versions, date("2026-11-16"))?.amount.toString()).toBe("2000");
        expect(salaryOn(versions, date("2025-12-31"))).toBeNull();

        expect(monthCurrency([salary(1, "2026-12-01", "USD")], november.periodEnd)).toBe("UAH");
        expect(monthCurrency([salary(1, "2026-11-01", "USD")], november.periodEnd)).toBe("USD");
    });

    it("groups counted rows by type with each row's own rate", () => {
        const [group] = groupTimesByType([
            {
                timeEntryId: "t1",
                timeTypeId: "type-1",
                workDate: date("2026-11-02"),
                typeName: "Work",
                minutes: 90,
                multiplier: D(1),
                hourlyRate: D("10"),
                amount: D("15"),
                timeEntry: { projectId: "p1", workDayId: "d1" },
            },
            {
                timeEntryId: "t2",
                timeTypeId: "type-1",
                workDate: date("2026-11-20"),
                typeName: "Work",
                minutes: 30,
                multiplier: D(1),
                hourlyRate: D("20"),
                amount: D("10"),
                timeEntry: { projectId: "p1", workDayId: "d2" },
            },
        ]);

        expect(group).toMatchObject({ minutes: 120, hours: 2, amount: 25 });
        expect(group.timeEntries.map((entry) => entry.hourlyRate)).toEqual([10, 20]);
    });
});

describe("PayrollEntryService.createForPayroll", () => {
    it("creates an entry per employee in the month's currency and pulls approved time", async () => {
        const { service, repository, tx } = makeService();
        repository.listSalaries.mockResolvedValue([
            salary(16800, "2026-01-01"),
            salary(33600, "2026-11-16"),
        ]);
        repository.listUncountedApprovedTime.mockResolvedValue([
            timeRow("t1", "2026-11-13"),
            timeRow("t2", "2026-11-16"),
        ]);

        await service.createForPayroll(COMPANY_ID, november, tx);

        expect(repository.createEntries).toHaveBeenCalledWith(
            [
                {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    payrollId: november.id,
                    currency: "UAH",
                    totalAmount: D(0),
                },
                {
                    companyId: COMPANY_ID,
                    employeeId: "employee-2",
                    payrollId: november.id,
                    currency: "UAH",
                    totalAmount: D(0),
                },
            ],
            tx,
        );
        // Each row takes the salary in force on its own day: 100/h before the 16th, 200/h after.
        expect(
            repository.createTime.mock.calls.map(([data]) => [
                data.hourlyRate.toString(),
                data.amount.toString(),
            ]),
        ).toEqual([
            ["100", "1200"],
            ["200", "2400"],
        ]);
        expect(repository.createTime.mock.calls[0][0]).toMatchObject({
            timeEntryId: "t1",
            payrollEntryId: ENTRY_ID,
            employeeId: EMPLOYEE_ID,
            workDate: date("2026-11-13"),
            typeName: "Overtime",
        });
        expect(repository.updateTotal).toHaveBeenCalledTimes(1);
    });

    it("counts the month's weekdays of approved paid leave", async () => {
        const { service, repository, tx } = makeService();
        repository.listPaidLeaveInMonth.mockResolvedValue([
            {
                id: "leave-1",
                employeeId: EMPLOYEE_ID,
                timeTypeId: "pto",
                startDate: date("2026-11-27"),
                endDate: date("2026-12-04"),
                balance: {
                    timeType: { name: "Paid Time Off", leavePolicy: { payMultiplier: D("0.8") } },
                },
            },
        ]);
        repository.listCountedLeaveDates.mockResolvedValue([date("2026-11-27")]);

        await service.createForPayroll(COMPANY_ID, november, tx);

        // Fri 27 is already counted; Mon 30 is the only other November weekday.
        expect(repository.createLeave).toHaveBeenCalledTimes(1);
        expect(repository.createLeave.mock.calls[0][0]).toMatchObject({
            leaveRequestId: "leave-1",
            leaveDate: date("2026-11-30"),
            minutes: 480,
            hourlyRate: D(100),
            amount: D(640),
        });
    });

    it("links adjustments of the month in the entry's currency and skips the rest", async () => {
        const { service, repository, tx } = makeService();
        repository.listUnlinkedAdjustments.mockResolvedValue([
            { id: "a1", employeeId: EMPLOYEE_ID, currency: "UAH", effectiveAt: new Date() },
            { id: "a2", employeeId: EMPLOYEE_ID, currency: "USD", effectiveAt: new Date() },
        ]);

        await service.createForPayroll(COMPANY_ID, november, tx);

        expect(repository.listUnlinkedAdjustments).toHaveBeenCalledWith(
            COMPANY_ID,
            new Date("2026-10-31T22:00:00.000Z"),
            new Date("2026-11-30T22:00:00.000Z"),
            tx,
        );
        expect(repository.linkAdjustment).toHaveBeenCalledTimes(1);
        expect(repository.linkAdjustment).toHaveBeenCalledWith(
            {
                companyId: COMPANY_ID,
                adjustmentId: "a1",
                payrollEntryId: ENTRY_ID,
                employeeId: EMPLOYEE_ID,
                currency: "UAH",
            },
            tx,
        );
    });
});

describe("PayrollEntryService.addApprovedDay", () => {
    it("counts every entry of the day and recalculates the total", async () => {
        const { service, repository, tx } = makeService();
        repository.listDayTime.mockResolvedValue([timeRow("t1", "2026-11-13", 60)]);
        repository.getTotalsInput.mockResolvedValue({
            rowAmounts: [D("150")],
            adjustments: [{ type: "BONUS", amount: D("50") }],
        });

        await service.addApprovedDay(COMPANY_ID, november.id, "day-1", tx);

        expect(repository.listDayTime).toHaveBeenCalledWith(COMPANY_ID, "day-1", tx);
        expect(repository.createTime.mock.calls[0][0].amount).toEqual(D(150));
        expect(repository.updateTotal).toHaveBeenCalledWith(ENTRY_ID, D(200), tx);
    });

    it("creates the entry of an employee hired after the month opened", async () => {
        const { service, repository, tx } = makeService();
        repository.findEntry.mockResolvedValue(null);
        repository.listDayTime.mockResolvedValue([timeRow("t1", "2026-11-13")]);

        await service.addApprovedDay(COMPANY_ID, november.id, "day-1", tx);

        expect(repository.createEntry).toHaveBeenCalledWith(
            {
                companyId: COMPANY_ID,
                employeeId: EMPLOYEE_ID,
                payrollId: november.id,
                currency: "UAH",
                totalAmount: D(0),
            },
            tx,
        );
        expect(repository.createTime.mock.calls[0][0].payrollEntryId).toBe("new-entry");
    });
});

describe("PayrollEntryService paid leave and adjustments", () => {
    const leave = {
        leaveRequestId: "leave-1",
        employeeId: EMPLOYEE_ID,
        timeTypeId: "pto",
        typeName: "Paid Time Off",
        payMultiplier: D(1),
        days: [date("2026-11-30"), date("2026-12-01")],
    };

    it("counts days only in months that already have a payroll", async () => {
        const { service, repository, tx } = makeService();
        repository.lockMonthShared.mockImplementation(async (_company: string, start: Date) =>
            start.getTime() === november.periodStart.getTime()
                ? { ...november, status: "OPEN" }
                : null,
        );

        await service.addPaidLeave(COMPANY_ID, leave, tx);

        expect(repository.createLeave).toHaveBeenCalledTimes(1);
        expect(repository.createLeave.mock.calls[0][0].leaveDate).toEqual(date("2026-11-30"));
    });

    it("refuses days of a closed month", async () => {
        const { service, repository, tx } = makeService();
        repository.lockMonthShared.mockResolvedValue({ ...november, status: "CLOSED" });

        await expect(service.addPaidLeave(COMPANY_ID, leave, tx)).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_ENTRY_MESSAGES.PAYROLL_NOT_OPEN,
        });
    });

    const adjustment = {
        id: "a1",
        employeeId: EMPLOYEE_ID,
        currency: "UAH" as const,
        effectiveAt: new Date("2026-11-10T10:00:00.000Z"),
    };

    it("leaves an adjustment unlinked while its month has no payroll", async () => {
        const { service, repository, tx } = makeService();
        repository.lockMonthShared.mockResolvedValue(null);

        await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).resolves.toBeNull();
        expect(repository.lockMonthShared).toHaveBeenCalledWith(COMPANY_ID, date("2026-11-01"), tx);
        expect(repository.linkAdjustment).not.toHaveBeenCalled();
    });

    it("links an adjustment in the entry's currency and refuses another currency", async () => {
        const { service, repository, tx } = makeService();

        await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).resolves.toBe(november.id);
        expect(repository.linkAdjustment).toHaveBeenCalledTimes(1);

        await expect(
            service.linkAdjustment(COMPANY_ID, { ...adjustment, currency: "USD" }, tx),
        ).rejects.toMatchObject({ message: PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH });
    });

    it("does not link twice an adjustment that opening its month already linked", async () => {
        const { service, repository, tx } = makeService();
        repository.findAdjustmentLink.mockResolvedValue({ id: "link-1", payrollEntryId: ENTRY_ID });

        await expect(service.linkAdjustment(COMPANY_ID, adjustment, tx)).resolves.toBe(november.id);
        expect(repository.findAdjustmentLink).toHaveBeenCalledWith(COMPANY_ID, adjustment.id, tx);
        expect(repository.linkAdjustment).not.toHaveBeenCalled();
        expect(repository.updateTotal).not.toHaveBeenCalled();
    });
});

describe("PayrollEntryService.applySalaryVersion", () => {
    function openEntry(adjustments = 0) {
        return {
            id: ENTRY_ID,
            currency: "UAH",
            payroll: november,
            times: [
                { timeEntryId: "t1", workDate: date("2026-11-20"), minutes: 60, multiplier: D(1) },
            ],
            leaves: [
                {
                    leaveRequestId: "leave-1",
                    leaveDate: date("2026-11-23"),
                    minutes: 480,
                    payMultiplier: D("0.8"),
                },
            ],
            _count: { adjustments },
        };
    }

    it("re-rates the rows of the range at the salary in force on their days", async () => {
        const { service, repository, tx } = makeService();
        repository.listOpenEntriesInRange.mockResolvedValue([openEntry()]);
        repository.listSalaries.mockResolvedValue([
            salary(16800, "2026-01-01"),
            salary(33600, "2026-11-16"),
        ]);

        await service.applySalaryVersion(COMPANY_ID, EMPLOYEE_ID, date("2026-11-16"), null, tx);

        expect(repository.listOpenEntriesInRange).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            date("2026-11-16"),
            null,
            tx,
        );
        expect(repository.updateTimeRate).toHaveBeenCalledWith(
            "t1",
            { hourlyRate: D(200), amount: D(200) },
            tx,
        );
        expect(repository.updateLeaveRate).toHaveBeenCalledWith(
            { leaveRequestId: "leave-1", leaveDate: date("2026-11-23") },
            { hourlyRate: D(200), amount: D(1280) },
            tx,
        );
        expect(repository.updateEntryCurrency).not.toHaveBeenCalled();
        expect(repository.updateTotal).toHaveBeenCalled();
    });

    it("moves a month to the new currency, unless it has adjustments in the old one", async () => {
        const { service, repository, tx } = makeService();
        repository.listSalaries.mockResolvedValue([salary(1000, "2026-11-01", "USD")]);
        repository.listOpenEntriesInRange.mockResolvedValue([openEntry()]);

        await service.applySalaryVersion(COMPANY_ID, EMPLOYEE_ID, date("2026-11-01"), null, tx);
        expect(repository.updateEntryCurrency).toHaveBeenCalledWith(ENTRY_ID, "USD", tx);

        repository.listOpenEntriesInRange.mockResolvedValue([openEntry(1)]);
        await expect(
            service.applySalaryVersion(COMPANY_ID, EMPLOYEE_ID, date("2026-11-01"), null, tx),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYROLL_ENTRY_MESSAGES.CURRENCY_MISMATCH,
        });
    });
});

describe("payment summaries", () => {
    const viewer = { userId: "account", role: "HR" as const, companyId: "company-1" };

    function makeSummaryService(rows: { listByPayroll?: unknown[]; listForSummary?: unknown[] }) {
        const repository = {
            listByPayroll: vi.fn().mockResolvedValue(rows.listByPayroll ?? []),
            listForSummary: vi.fn().mockResolvedValue(rows.listForSummary ?? []),
        };
        const personalData = { getSalaryViewScope: vi.fn().mockResolvedValue({ all: true }) };
        const service = new PayrollEntryService(
            repository as unknown as PayrollEntryRepository,
            personalData as unknown as EmployeePersonalDataService,
        );
        return { service, repository, personalData };
    }

    it("splits payments into paid, reserved and what is left", () => {
        expect(
            summarizePayments(D("1000.00"), [
                { amount: D("400.00"), status: "PAID" },
                { amount: D("100.10"), status: "APPROVED" },
                { amount: D("50.00"), status: "DRAFT" },
                { amount: D("300.00"), status: "REJECTED" },
                { amount: D("200.00"), status: "CANCELLED" },
            ]),
        ).toEqual({ paidAmount: 400, reservedAmount: 150.1, remainingAmount: 449.9 });
    });

    it("owes nothing for a negative total", () => {
        expect(summarizePayments(D("-20.00"), [])).toEqual({
            paidAmount: 0,
            reservedAmount: 0,
            remainingAmount: 0,
        });
    });

    it("lists a month's entries with the employee and payment sums", async () => {
        const { service, repository } = makeSummaryService({
            listByPayroll: [
                {
                    id: ENTRY_ID,
                    employeeId: EMPLOYEE_ID,
                    payrollId: "payroll-1",
                    totalAmount: D("500.00"),
                    currency: "UAH",
                    employee: { fullName: "Olena", position: "QA" },
                    payments: [{ amount: D("200.00"), status: "PAID" }],
                },
            ],
        });

        await expect(service.listByPayroll(viewer, "payroll-1")).resolves.toEqual([
            {
                id: ENTRY_ID,
                employeeId: EMPLOYEE_ID,
                payrollId: "payroll-1",
                totalAmount: 500,
                currency: "UAH",
                employeeName: "Olena",
                employeePosition: "QA",
                paidAmount: 200,
                reservedAmount: 0,
                remainingAmount: 300,
            },
        ]);
        expect(repository.listByPayroll).toHaveBeenCalledWith("company-1", "payroll-1", {});
    });

    it("sums every payroll month per currency, counting a negative total as 0", async () => {
        const { service } = makeSummaryService({
            listForSummary: [
                {
                    payrollId: "p1",
                    currency: "USD",
                    totalAmount: D("100.10"),
                    payments: [{ amount: D("100.10") }],
                },
                { payrollId: "p1", currency: "USD", totalAmount: D("50.00"), payments: [] },
                { payrollId: "p1", currency: "UAH", totalAmount: D("-5.00"), payments: [] },
                { payrollId: "p2", currency: "UAH", totalAmount: D("10.00"), payments: [] },
            ],
        });

        const summaries = await service.summarizeByPayroll(viewer);

        expect(summaries.get("p1")).toEqual({
            entries: 3,
            // UAH owes nothing (a negative total counts as 0), so it is left out.
            totals: [{ currency: "USD", totalAmount: 150.1, paidAmount: 100.1 }],
        });
        expect(summaries.get("p2")?.entries).toBe(1);
    });

    it("responds 404 to a viewer without an employee", async () => {
        const { service, personalData, repository } = makeSummaryService({});
        personalData.getSalaryViewScope.mockResolvedValue(null);

        await expect(service.summarizeByPayroll(viewer)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
        expect(repository.listForSummary).not.toHaveBeenCalled();
    });
});
