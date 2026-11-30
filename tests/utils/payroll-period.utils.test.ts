import { describe, expect, it } from "vitest";

import { payrollPeriodAt } from "../../src/utils/payroll-period.util.js";

// Kyiv midnight as an instant: UTC+2 in winter, UTC+3 in summer.
const kyiv = (date: string, offsetHours = 2) =>
    new Date(new Date(`${date}T00:00:00Z`).getTime() - offsetHours * 60 * 60 * 1000);
const noonUtc = (date: string) => new Date(`${date}T12:00:00Z`);

describe("payrollPeriodAt", () => {
    it("is the calendar month for [1]", () => {
        expect(payrollPeriodAt([1], noonUtc("2026-11-20"))).toEqual({
            periodStart: kyiv("2026-11-01"),
            periodEnd: kyiv("2026-12-01"),
        });
    });

    it("runs from the 25th to the 25th, reaching back into the previous month", () => {
        expect(payrollPeriodAt([25], noonUtc("2026-11-20"))).toEqual({
            periodStart: kyiv("2026-10-25", 3),
            periodEnd: kyiv("2026-11-25"),
        });
        expect(payrollPeriodAt([25], noonUtc("2026-11-25"))).toEqual({
            periodStart: kyiv("2026-11-25"),
            periodEnd: kyiv("2026-12-25"),
        });
    });

    it("splits a month in two for [1, 16]", () => {
        expect(payrollPeriodAt([1, 16], noonUtc("2026-11-03"))).toEqual({
            periodStart: kyiv("2026-11-01"),
            periodEnd: kyiv("2026-11-16"),
        });
        expect(payrollPeriodAt([16, 1], noonUtc("2026-11-20"))).toEqual({
            periodStart: kyiv("2026-11-16"),
            periodEnd: kyiv("2026-12-01"),
        });
    });

    it("moves day 31 to the last day of a shorter month", () => {
        expect(payrollPeriodAt([31], noonUtc("2026-02-10"))).toEqual({
            periodStart: kyiv("2026-01-31"),
            periodEnd: kyiv("2026-02-28"),
        });
        expect(payrollPeriodAt([31], noonUtc("2026-03-05"))).toEqual({
            periodStart: kyiv("2026-02-28"),
            periodEnd: kyiv("2026-03-31", 3),
        });
    });

    it("merges days that fall on the same date in a short month", () => {
        // 30 and 31 both become 28 Feb.
        expect(payrollPeriodAt([30, 31], noonUtc("2026-02-28"))).toEqual({
            periodStart: kyiv("2026-02-28"),
            periodEnd: kyiv("2026-03-30", 3),
        });
    });

    it("uses the Kyiv date, so 23:30 UTC on 31 Oct is already November", () => {
        expect(payrollPeriodAt([1], new Date("2026-10-31T23:30:00Z"))).toEqual({
            periodStart: kyiv("2026-11-01"),
            periodEnd: kyiv("2026-12-01"),
        });
    });

    it("falls back to monthly from the 1st without days", () => {
        expect(payrollPeriodAt([], noonUtc("2026-11-20"))).toEqual({
            periodStart: kyiv("2026-11-01"),
            periodEnd: kyiv("2026-12-01"),
        });
    });
});
