import { afterEach, describe, expect, it, vi } from "vitest";

import { payrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import { salaryPageService } from "../../src/modules/salary-ssr/salary-ssr.service.js";

vi.mock("../../src/modules/payroll-entries/payroll-entry.service.js", () => ({
    payrollEntryService: { getOwnHistory: vi.fn() },
}));

const NOW = new Date(2026, 11, 15, 12);
const ACTOR = { userId: "account", role: "WORKER", companyId: "company" } as const;

type History = Awaited<ReturnType<typeof payrollEntryService.getOwnHistory>>;

const month = (overrides: Partial<History[number]> = {}): History[number] => ({
    periodStart: "2026-11-01",
    workingHours: 160,
    payrollStatus: "PAID",
    currency: "USD",
    totalAmount: 3_450,
    rows: [
        { minutes: 9_600, multiplier: 1, hourlyRate: 20, amount: 3_200 },
        { minutes: 300, multiplier: 1.5, hourlyRate: 20, amount: 150 },
    ],
    adjustments: [
        { type: "BONUS", amount: 200, date: "2026-11-10" },
        { type: "DEDUCTION", amount: 100, date: "2026-11-20" },
    ],
    payments: [{ amount: 3_450, date: "2026-12-05" }],
    ...overrides,
});

const december = month({
    periodStart: "2026-12-01",
    payrollStatus: "OPEN",
    totalAmount: 400,
    rows: [{ minutes: 1_200, multiplier: 1, hourlyRate: 20, amount: 400 }],
    adjustments: [],
    payments: [],
});

const load = (history: History) =>
    vi.mocked(payrollEntryService.getOwnHistory).mockResolvedValue(history);

describe("salaryPageService with stored payroll", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("reads the history of the signed-in actor", async () => {
        load([]);

        await salaryPageService.getHistory(ACTOR, 1, NOW);

        expect(payrollEntryService.getOwnHistory).toHaveBeenCalledExactlyOnceWith(ACTOR);
    });

    it("lists a paid salary on its payment date with the worked hours, plus bonuses and fines", async () => {
        load([month(), december]);

        const data = await salaryPageService.getChangesList(
            ACTOR,
            { from: "2026-11-01", to: "2026-12-31", page: 1 },
            NOW,
        );

        expect(data.transactions.map(({ typeKey, date }) => [typeKey, date])).toEqual([
            ["salary", "2026-12-05"],
            ["fine", "2026-11-20"],
            ["bonus", "2026-11-10"],
        ]);
        expect(data.transactions[0]).toMatchObject({
            hoursWorked: 165,
            amount: "+3,350.00 USD",
        });
        expect(data.transactions[1].amount).toBe("−100.00 USD");
        expect(data.total.amount).toBe("+3,450.00 USD");
    });

    it("does not list a salary that has not been paid yet", async () => {
        load([december]);

        const data = await salaryPageService.getChangesList(ACTOR, { page: 1 }, NOW);

        expect(data.transactions).toEqual([]);
        expect(data.total.amount).toBe("+0.00 USD");
    });

    it("splits a payout into base pay and overtime by the row multiplier", async () => {
        load([month(), december]);

        const [current, previous] = (await salaryPageService.getHistory(ACTOR, 1, NOW)).payouts;

        expect(current).toMatchObject({
            id: "2026-12-01",
            payDate: null,
            payDateLabel: "Not paid yet",
            isOngoing: true,
            amount: "400.00 USD",
        });
        expect(current.status.key).toBe("upcoming");
        expect(previous.status.key).toBe("paid");
        expect(previous.payDate).toBe("2026-12-05");
        expect(previous.details).toMatchObject({
            hoursWorked: 165,
            normHours: 160,
            baseHours: 160,
            overtimeHours: 5,
            base: "3,200.00 USD",
            overtime: "150.00 USD",
            overtimeRate: "30.00 USD / h",
            total: "3,450.00 USD",
        });
    });

    it("treats a partly paid month as upcoming", async () => {
        load([month({ payments: [{ amount: 1_000, date: "2026-12-05" }] })]);

        const [payout] = (await salaryPageService.getHistory(ACTOR, 1, NOW)).payouts;

        expect(payout.status.key).toBe("upcoming");
    });

    it("builds the yearly table from the same months and sums the paid ones", async () => {
        load([month(), december]);

        const table = await salaryPageService.getYearlyTable(ACTOR, undefined, NOW);

        expect(table.year).toBe(2026);
        expect(table.rows.map((row) => row.id)).toEqual(["2026-11-01", "2026-12-01"]);
        expect(table.totals).toMatchObject({
            total: "3,850.00 USD",
            paid: "3,450.00 USD",
            hasUnpaid: true,
        });
    });

    it("returns empty pages when the employee has no payroll months", async () => {
        load([]);

        const history = await salaryPageService.getHistory(ACTOR, 1, NOW);
        const table = await salaryPageService.getYearlyTable(ACTOR, undefined, NOW);

        expect(history.payouts).toEqual([]);
        expect(table.rows).toEqual([]);
    });
});
