import { describe, expect, it } from "vitest";

import { countWorkingHours } from "../../src/utils/working-hours.util.js";

// Kyiv midnight as UTC: UTC+2 in winter, UTC+3 in summer.
const kyivMidnight = (date: string, offsetHours = 2) =>
    new Date(new Date(`${date}T00:00:00Z`).getTime() - offsetHours * 60 * 60 * 1000);

describe("countWorkingHours", () => {
    it("counts weekdays × 8 of a calendar month", () => {
        // November 2026: 21 weekdays.
        expect(countWorkingHours(kyivMidnight("2026-11-01"), kyivMidnight("2026-12-01"))).toBe(168);
        // February 2026: 20 weekdays.
        expect(countWorkingHours(kyivMidnight("2026-02-01"), kyivMidnight("2026-03-01"))).toBe(160);
    });

    it("counts a period that is not a calendar month", () => {
        // Mon 16 Nov – Sun 29 Nov 2026 inclusive: 10 weekdays.
        expect(countWorkingHours(kyivMidnight("2026-11-16"), kyivMidnight("2026-11-30"))).toBe(80);
    });

    it("does not count the day an end at local midnight points to", () => {
        // Mon 16 Nov only.
        expect(countWorkingHours(kyivMidnight("2026-11-16"), kyivMidnight("2026-11-17"))).toBe(8);
    });

    it("counts a partial last day", () => {
        const end = new Date(kyivMidnight("2026-11-17").getTime() + 60 * 60 * 1000);

        expect(countWorkingHours(kyivMidnight("2026-11-16"), end)).toBe(16);
    });

    it("uses Kyiv dates across the DST change", () => {
        // March 2026: 22 weekdays; Kyiv moves to UTC+3 on 29 March.
        expect(countWorkingHours(kyivMidnight("2026-03-01"), kyivMidnight("2026-04-01", 3))).toBe(
            176,
        );
    });

    it("returns 0 for a weekend or an empty period", () => {
        expect(countWorkingHours(kyivMidnight("2026-11-21"), kyivMidnight("2026-11-23"))).toBe(0);
        expect(countWorkingHours(kyivMidnight("2026-11-23"), kyivMidnight("2026-11-23"))).toBe(0);
    });
});
