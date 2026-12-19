import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { paymentService } from "../../src/modules/payments/payment.service.js";
import { payrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import {
    formatMoney,
    monthLabel,
    payrollPageService,
} from "../../src/modules/payroll-ssr/payroll-ssr.service.js";
import { payrollService } from "../../src/modules/payrolls/payroll.service.js";
import { userAccountService } from "../../src/modules/user-accounts/user-account.service.js";
import { workDayService } from "../../src/modules/work-days/work-day.service.js";

import type { Role } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));
vi.mock("../../src/modules/payments/payment.service.js", () => ({
    paymentService: { list: vi.fn(), countByStatus: vi.fn() },
}));
vi.mock("../../src/modules/payroll-entries/payroll-entry.service.js", () => ({
    payrollEntryService: { listByPayroll: vi.fn(), summarizeByPayroll: vi.fn() },
}));
vi.mock("../../src/modules/payrolls/payroll.service.js", () => ({
    payrollService: { getAll: vi.fn(), getById: vi.fn() },
}));
vi.mock("../../src/modules/user-accounts/user-account.service.js", () => ({
    userAccountService: { getEmployeeByAccountId: vi.fn() },
}));
vi.mock("../../src/modules/work-days/work-day.service.js", () => ({
    workDayService: { listViewableEmployees: vi.fn() },
}));

const actor = (role: Role = "HR") => ({ userId: "account", role, companyId: "company" });

// "Today" is 2026-12-19 in Kyiv: November has ended, December has not.
const NOVEMBER = {
    id: "p-nov",
    periodStart: "2026-11-01",
    periodEnd: "2026-12-01",
    workingHours: 168,
    status: "OPEN" as const,
};
const DECEMBER = { ...NOVEMBER, id: "p-dec", periodStart: "2026-12-01", periodEnd: "2027-01-01" };
const OCTOBER = {
    ...NOVEMBER,
    id: "p-oct",
    periodStart: "2026-10-01",
    periodEnd: "2026-11-01",
    status: "CLOSED" as const,
};

function entry(employeeId: string, totals: Record<string, number>) {
    return {
        id: `entry-${employeeId}`,
        employeeId,
        payrollId: OCTOBER.id,
        currency: "USD" as const,
        employeeName: employeeId,
        employeePosition: null,
        totalAmount: 0,
        paidAmount: 0,
        reservedAmount: 0,
        remainingAmount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...totals,
    };
}

describe("payrollPageService", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-19T10:00:00.000Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    it("formats months and money", () => {
        expect(monthLabel("2026-11-01")).toBe("November 2026");
        expect(formatMoney(1234.5, "USD")).toBe("USD 1,234.50");
    });

    it("offers close only for an ended OPEN month and reopen for a CLOSED one to OWNER/HR", async () => {
        vi.mocked(payrollService.getAll).mockResolvedValue([DECEMBER, NOVEMBER, OCTOBER] as never);
        vi.mocked(payrollEntryService.summarizeByPayroll).mockResolvedValue(
            new Map([["p-nov", { entries: 2, totals: [] }]]),
        );

        const { months, canManageMonths } = await payrollPageService.payrolls(actor("HR"));

        expect(canManageMonths).toBe(true);
        expect(
            months.map(({ id, canClose, canReopen, entries }) => ({
                id,
                canClose,
                canReopen,
                entries,
            })),
        ).toEqual([
            { id: "p-dec", canClose: false, canReopen: false, entries: 0 },
            { id: "p-nov", canClose: true, canReopen: false, entries: 2 },
            { id: "p-oct", canClose: false, canReopen: true, entries: 0 },
        ]);
        expect(months[1]).toMatchObject({ label: "November 2026", statusLabel: "Open" });
    });

    it("never offers month actions to a MANAGER", async () => {
        vi.mocked(payrollService.getAll).mockResolvedValue([NOVEMBER, OCTOBER] as never);
        vi.mocked(payrollEntryService.summarizeByPayroll).mockResolvedValue(new Map());

        const { months, canManageMonths } = await payrollPageService.payrolls(actor("MANAGER"));

        expect(canManageMonths).toBe(false);
        expect(months.every((month) => !month.canClose && !month.canReopen)).toBe(true);
    });

    it("summarises a month per currency and marks each entry's payment state", async () => {
        vi.mocked(payrollService.getById).mockResolvedValue(OCTOBER as never);
        vi.mocked(payrollEntryService.listByPayroll).mockResolvedValue([
            entry("d", { totalAmount: -5 }),
            entry("c", { totalAmount: 80, paidAmount: 80 }),
            entry("b", { totalAmount: 100.1, paidAmount: 50, reservedAmount: 50.1 }),
            entry("a", { totalAmount: 100, remainingAmount: 100 }),
        ] as never);

        const page = await payrollPageService.payrollMonth(actor(), OCTOBER.id);

        // Listed by what still needs paying.
        expect(page.entries.map((item) => item.state.key)).toEqual([
            "unpaid",
            "partial",
            "paid",
            "nothing",
        ]);
        expect(page.totals).toEqual([
            {
                currency: "USD",
                totalAmount: 280.1,
                paidAmount: 130,
                reservedAmount: 50.1,
                remainingAmount: 100,
            },
        ]);
        expect(page).toMatchObject({ canCreatePayments: true, canClose: false, canReopen: true });
        expect(page.entries.every((item) => item.canAct)).toBe(true);
        expect(userAccountService.getEmployeeByAccountId).not.toHaveBeenCalled();
    });

    it("lets a MANAGER act on subordinates only, not on their own entry", async () => {
        vi.mocked(payrollService.getById).mockResolvedValue(OCTOBER as never);
        vi.mocked(payrollEntryService.listByPayroll).mockResolvedValue([
            entry("manager", { totalAmount: 10, remainingAmount: 10 }),
            entry("report", { totalAmount: 10, remainingAmount: 10 }),
        ] as never);
        vi.mocked(userAccountService.getEmployeeByAccountId).mockResolvedValue({
            id: "manager",
        } as never);

        const page = await payrollPageService.payrollMonth(actor("MANAGER"), OCTOBER.id);

        expect(page.entries.map(({ employeeId, canAct }) => [employeeId, canAct])).toEqual([
            ["manager", false],
            ["report", true],
        ]);
    });

    it("builds the payments queue with tab counts and filter-preserving links", async () => {
        vi.mocked(paymentService.list).mockResolvedValue({
            payments: [
                {
                    id: "pay-1",
                    employeeId: "e1",
                    periodStart: "2026-10-01",
                    status: "PAID",
                    paidAt: new Date("2026-11-04T23:30:00.000Z"),
                    createdAt: new Date("2026-11-01T10:00:00.000Z"),
                },
            ],
            hasNext: true,
            page: 2,
            limit: 20,
        } as never);
        vi.mocked(paymentService.countByStatus).mockResolvedValue({ PENDING: 4, PAID: 9 });
        vi.mocked(payrollService.getAll).mockResolvedValue([OCTOBER] as never);
        vi.mocked(workDayService.listViewableEmployees).mockResolvedValue([] as never);

        const page = await payrollPageService.payments(actor(), {
            status: "PAID",
            payrollId: "p-oct",
            page: 2,
        });

        expect(paymentService.list).toHaveBeenCalledWith(actor(), {
            payrollId: "p-oct",
            employeeId: undefined,
            status: "PAID",
            page: 2,
            limit: 20,
        });
        expect(paymentService.countByStatus).toHaveBeenCalledWith(actor(), {
            payrollId: "p-oct",
            employeeId: undefined,
        });
        expect(page.tabs.find((tab) => tab.status === "PENDING")).toEqual({
            status: "PENDING",
            label: "Pending",
            count: 4,
            query: "payrollId=p-oct&status=PENDING",
            isActive: false,
        });
        expect(page.tabs.find((tab) => tab.isActive)?.status).toBe("PAID");
        // Paid at 01:30 in Kyiv on the 5th.
        expect(page.payments[0]).toMatchObject({
            periodLabel: "October 2026",
            statusLabel: "Paid",
            paidOn: "2026-11-05",
            canAct: true,
        });
        expect(page.pagination).toEqual({
            page: 2,
            hasPrevious: true,
            hasNext: true,
            query: "payrollId=p-oct&status=PAID",
        });
        expect(page.filters.months).toEqual([{ id: "p-oct", label: "October 2026" }]);
        expect(page.filters.selectedEmployee).toBeNull();
    });

    it("names the filtered employee only when they are visible to the viewer", async () => {
        const anna = { id: "e-anna", fullName: "Anna", position: "Designer", imageId: null };
        vi.mocked(paymentService.list).mockResolvedValue({
            payments: [],
            hasNext: false,
            page: 1,
            limit: 20,
        } as never);
        vi.mocked(paymentService.countByStatus).mockResolvedValue({});
        vi.mocked(payrollService.getAll).mockResolvedValue([] as never);
        vi.mocked(workDayService.listViewableEmployees).mockResolvedValue([anna] as never);

        const visible = await payrollPageService.payments(actor(), {
            status: "PENDING",
            employeeId: "e-anna",
            page: 1,
        });
        const hidden = await payrollPageService.payments(actor(), {
            status: "PENDING",
            employeeId: "e-other",
            page: 1,
        });

        expect(visible.filters.selectedEmployee).toEqual(anna);
        expect(hidden.filters.selectedEmployee).toBeNull();
    });
});
