import { describe, expect, it } from "vitest";

import { salaryPageService } from "../../src/modules/salary-ssr/salary-ssr.service.js";

const NOW = new Date(2026, 11, 15, 12);
const parseAmount = (amount: string) =>
    Number(amount.replace("−", "-").replace(/[+,]|\s\/ h$|\sUSD/g, ""));

describe("salaryPageService.getChangesList", () => {
    it("defaults to the current month and never shows entries after today", () => {
        const data = salaryPageService.getChangesList("account", { page: 1 }, NOW);

        expect(data.range).toEqual({ from: "2026-12-01", to: "2026-12-31", isCurrentMonth: true });
        expect(data.transactions.length).toBeGreaterThan(0);
        for (const transaction of data.transactions) {
            expect(transaction.date >= "2026-12-01" && transaction.date <= "2026-12-15").toBe(true);
        }
    });

    it("sorts newest first, shows hours only for salary and signs deductions", () => {
        const data = salaryPageService.getChangesList(
            "account",
            { from: "2025-01-01", to: "2026-12-31", page: 1 },
            NOW,
        );
        const dates = data.transactions.map((transaction) => transaction.date);

        expect(dates).toEqual([...dates].sort().reverse());
        for (const transaction of data.transactions) {
            expect(transaction.hoursWorked !== null).toBe(transaction.typeKey === "salary");
            expect(transaction.amount.startsWith("−")).toBe(transaction.isWithdrawal);
            expect(transaction.amount.endsWith(" USD")).toBe(true);
        }
    });

    it("puts the 16th transaction on page 2 and totals the whole range", () => {
        const query = { from: "2025-01-01", to: "2026-12-31" };
        const first = salaryPageService.getChangesList("account", { ...query, page: 1 }, NOW);
        const second = salaryPageService.getChangesList("account", { ...query, page: 2 }, NOW);

        expect(first.transactionsCount).toBeGreaterThan(15);
        expect(first.transactions).toHaveLength(15);
        expect(second.transactions[0].id).not.toBe(first.transactions[14].id);
        expect(first.pagination.pagesQuantity).toBe(Math.ceil(first.transactionsCount / 15));
        expect(first.pagination.prevQuery).toBeNull();
        expect(first.pagination.nextQuery).toBe("?from=2025-01-01&to=2026-12-31&page=2");
        expect(first.total).toEqual(second.total);
    });

    it("sums accruals minus deductions for the selected range", () => {
        const data = salaryPageService.getChangesList(
            "account",
            { from: "2026-11-01", to: "2026-11-30", page: 1 },
            NOW,
        );
        const sum = data.transactions.reduce((total, item) => total + parseAmount(item.amount), 0);

        expect(data.pagination.pagesQuantity).toBe(1);
        expect(parseAmount(data.total.amount)).toBeCloseTo(sum, 2);
    });

    it("swaps a reversed range and clamps a page past the end to the last page", () => {
        const data = salaryPageService.getChangesList(
            "account",
            { from: "2026-11-30", to: "2026-11-01", page: 99 },
            NOW,
        );

        expect(data.range).toEqual({ from: "2026-11-01", to: "2026-11-30", isCurrentMonth: false });
        expect(data.pagination.currentPage).toBe(data.pagination.pagesQuantity);
    });

    it("returns an empty first page for a range without transactions", () => {
        const data = salaryPageService.getChangesList(
            "account",
            { from: "2010-01-01", to: "2010-01-31", page: 1 },
            NOW,
        );

        expect(data.transactions).toEqual([]);
        expect(data.total).toEqual({ amount: "+0.00 USD", isNegative: false });
        expect(data.pagination.pagesQuantity).toBe(1);
    });

    it("returns the same history for the same account on every call", () => {
        const query = { from: "2025-01-01", to: "2026-12-31", page: 1 };

        expect(salaryPageService.getChangesList("account", query, NOW)).toEqual(
            salaryPageService.getChangesList("account", query, NOW),
        );
    });
});

describe("salaryPageService.getHistory", () => {
    it("lists one payout per month, newest first, 15 per page", () => {
        const first = salaryPageService.getHistory("account", 1, NOW);
        const second = salaryPageService.getHistory("account", 2, NOW);

        expect(first.payoutsCount).toBe(24);
        expect(first.payouts).toHaveLength(15);
        expect(second.payouts).toHaveLength(9);
        expect(first.payouts[0]).toMatchObject({
            id: "2026-12-01",
            payDate: "2027-01-05",
            periodLabel: "December 2026",
            isOngoing: true,
        });
        expect(first.payouts[1]).toMatchObject({ payDate: "2026-12-05", isOngoing: false });
        expect(first.pagination.nextQuery).toBe("?page=2");
    });

    it("marks past pay dates as paid and future ones as upcoming with days left", () => {
        const [current, previous] = salaryPageService.getHistory("account", 1, NOW).payouts;

        expect(current.status.key).toBe("upcoming");
        expect(current.daysUntilPay).toBe(21);
        expect(previous.status.key).toBe("paid");
        expect(previous.daysUntilPay).toBeNull();

        const beforePayDay = salaryPageService.getHistory("account", 1, new Date(2026, 11, 3, 12));
        expect(beforePayDay.payouts[1].status.key).toBe("upcoming");
        expect(beforePayDay.payouts[1].daysUntilPay).toBe(2);
    });

    it("breaks each payout into base, overtime, bonuses and fines that add up", () => {
        for (const payout of salaryPageService.getHistory("account", 1, NOW).payouts) {
            const details = payout.details;
            const rate = parseAmount(details.hourlyRate);

            expect(details.baseHours + details.overtimeHours).toBe(details.hoursWorked);
            expect(details.overtimeHours).toBe(
                Math.max(0, details.hoursWorked - details.normHours),
            );
            expect(parseAmount(details.base)).toBeCloseTo(details.baseHours * rate, 2);
            expect(parseAmount(details.overtimeRate)).toBeCloseTo(rate * 1.5, 2);
            expect(parseAmount(details.total)).toBeCloseTo(
                parseAmount(details.base) +
                    parseAmount(details.overtime) +
                    parseAmount(details.bonusesTotal) +
                    parseAmount(details.finesTotal),
                2,
            );
            expect(details.total).toBe(payout.amount);
        }
    });

    it("matches the paid salary in the changes list with base plus overtime", () => {
        const [, november] = salaryPageService.getHistory("account", 1, NOW).payouts;
        const changes = salaryPageService.getChangesList(
            "account",
            { from: november.payDate, to: november.payDate, page: 1 },
            NOW,
        );
        const salary = changes.transactions.find((item) => item.typeKey === "salary");

        expect(salary?.hoursWorked).toBe(november.details.hoursWorked);
        expect(parseAmount(salary?.amount ?? "")).toBeCloseTo(
            parseAmount(november.details.base) + parseAmount(november.details.overtime),
            2,
        );
    });
});

describe("salaryPageService.getYearlyTable", () => {
    it("defaults to the current year with one row per month in calendar order", () => {
        const data = salaryPageService.getYearlyTable("account", undefined, NOW);

        expect(data.year).toBe(2026);
        expect(data.rows.map((row) => row.id)).toEqual(
            Array.from(
                { length: 12 },
                (_, index) => `2026-${String(index + 1).padStart(2, "0")}-01`,
            ),
        );
        expect(data.prevYearQuery).toBe("?year=2025");
        expect(data.nextYearQuery).toBeNull();
    });

    it("falls back to the latest year when the requested one has no data", () => {
        expect(salaryPageService.getYearlyTable("account", 2010, NOW).year).toBe(2026);
        const previous = salaryPageService.getYearlyTable("account", 2025, NOW);
        expect(previous.year).toBe(2025);
        expect(previous.prevYearQuery).toBeNull();
        expect(previous.nextYearQuery).toBe("?year=2026");
    });

    it("matches each row with the history payout and sums the footer", () => {
        const table = salaryPageService.getYearlyTable("account", 2026, NOW);
        const history = salaryPageService.getHistory("account", 1, NOW).payouts;

        for (const row of table.rows) {
            const payout = history.find((item) => item.id === row.id);
            expect(row.total).toBe(payout?.amount);
            expect(row.status.key).toBe(payout?.status.key);
            expect(row.hoursWorked).toBe(payout?.details.hoursWorked);
        }
        const totalOfRows = table.rows.reduce((sum, row) => sum + parseAmount(row.total), 0);
        expect(parseAmount(table.totals.total)).toBeCloseTo(totalOfRows, 2);
        expect(table.totals.hoursWorked).toBe(
            table.rows.reduce((sum, row) => sum + row.hoursWorked, 0),
        );
    });

    it("counts only paid months in the paid-so-far total", () => {
        const table = salaryPageService.getYearlyTable("account", 2026, NOW);
        const paid = table.rows
            .filter((row) => row.status.key === "paid")
            .reduce((sum, row) => sum + parseAmount(row.total), 0);

        expect(table.totals.hasUnpaid).toBe(true);
        expect(table.rows.at(-1)?.status.key).toBe("upcoming");
        expect(parseAmount(table.totals.paid)).toBeCloseTo(paid, 2);
        expect(salaryPageService.getYearlyTable("account", 2025, NOW).totals.hasUnpaid).toBe(false);
    });
});
