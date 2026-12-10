import { describe, expect, it } from "vitest";

import { salaryPageService } from "../../src/modules/salary-ssr/salary-ssr.service.js";

const NOW = new Date(2026, 11, 10, 12);
const parseAmount = (amount: string) =>
    Number(amount.replace("−", "-").replace(/[+,]|\sUSD$/g, ""));

describe("salaryPageService.getPageData", () => {
    it("defaults to the current month and never shows entries after today", () => {
        const data = salaryPageService.getPageData("account", { page: 1 }, NOW);

        expect(data.range).toEqual({ from: "2026-12-01", to: "2026-12-31", isCurrentMonth: true });
        expect(data.transactions.length).toBeGreaterThan(0);
        for (const transaction of data.transactions) {
            expect(transaction.date >= "2026-12-01" && transaction.date <= "2026-12-10").toBe(true);
        }
    });

    it("sorts newest first, shows hours only for salary and signs deductions", () => {
        const data = salaryPageService.getPageData(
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
        const first = salaryPageService.getPageData("account", { ...query, page: 1 }, NOW);
        const second = salaryPageService.getPageData("account", { ...query, page: 2 }, NOW);

        expect(first.transactionsCount).toBeGreaterThan(15);
        expect(first.transactions).toHaveLength(15);
        expect(second.transactions[0].id).not.toBe(first.transactions[14].id);
        expect(first.pagination.pagesQuantity).toBe(Math.ceil(first.transactionsCount / 15));
        expect(first.pagination.prevQuery).toBeNull();
        expect(first.pagination.nextQuery).toBe("?from=2025-01-01&to=2026-12-31&page=2");
        expect(first.total).toEqual(second.total);
    });

    it("sums accruals minus deductions for the selected range", () => {
        const data = salaryPageService.getPageData(
            "account",
            { from: "2026-11-01", to: "2026-11-30", page: 1 },
            NOW,
        );
        const sum = data.transactions.reduce((total, item) => total + parseAmount(item.amount), 0);

        expect(data.transactionsCount).toBeLessThanOrEqual(15);
        expect(data.pagination.pagesQuantity).toBe(1);
        expect(parseAmount(data.total.amount)).toBeCloseTo(sum, 2);
    });

    it("swaps a reversed range and clamps a page past the end to the last page", () => {
        const data = salaryPageService.getPageData(
            "account",
            { from: "2026-11-30", to: "2026-11-01", page: 99 },
            NOW,
        );

        expect(data.range).toEqual({ from: "2026-11-01", to: "2026-11-30", isCurrentMonth: false });
        expect(data.pagination.currentPage).toBe(data.pagination.pagesQuantity);
    });

    it("returns an empty first page for a range without transactions", () => {
        const data = salaryPageService.getPageData(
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

        expect(salaryPageService.getPageData("account", query, NOW)).toEqual(
            salaryPageService.getPageData("account", query, NOW),
        );
    });
});
