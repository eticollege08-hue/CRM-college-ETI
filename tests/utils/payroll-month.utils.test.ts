import { afterEach, describe, expect, it, vi } from "vitest";

import {
    hasPayrollMonthEnded,
    payrollMonthInstants,
    payrollMonthOfDate,
    payrollMonthOfInstant,
} from "../../src/utils/payroll-month.util.js";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

afterEach(() => {
    vi.useRealTimers();
});

describe("payroll month", () => {
    it("is the calendar month of a day with its weekday hours", () => {
        expect(payrollMonthOfDate(date("2026-11-27"))).toEqual({
            periodStart: date("2026-11-01"),
            periodEnd: date("2026-12-01"),
            workingHours: 168,
        });
        expect(payrollMonthOfDate(date("2026-02-28")).workingHours).toBe(160);
        expect(payrollMonthOfDate(date("2026-12-31")).periodEnd).toEqual(date("2027-01-01"));
    });

    it("takes the month of an instant in Kyiv time", () => {
        // 23:30 UTC on Oct 31 is already Nov 1 in Kyiv.
        expect(payrollMonthOfInstant(new Date("2026-10-31T23:30:00.000Z")).periodStart).toEqual(
            date("2026-11-01"),
        );
    });

    it("bounds the month by Kyiv midnights, across a DST change", () => {
        expect(payrollMonthInstants(payrollMonthOfDate(date("2026-10-10")))).toEqual({
            from: new Date("2026-09-30T21:00:00.000Z"),
            to: new Date("2026-10-31T22:00:00.000Z"),
        });
    });

    it("has ended only from the first day of the next month", () => {
        vi.useFakeTimers();
        const november = payrollMonthOfDate(date("2026-11-10"));

        vi.setSystemTime(new Date("2026-11-30T21:00:00.000Z"));
        expect(hasPayrollMonthEnded(november)).toBe(false);
        vi.setSystemTime(new Date("2026-11-30T22:00:00.000Z"));
        expect(hasPayrollMonthEnded(november)).toBe(true);
    });
});
