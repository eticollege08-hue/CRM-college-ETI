import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";

import {
    accrualPeriodEnd,
    completedAccrualPeriods,
    dateFromDb,
    dateToDb,
    localDate,
    startOfLocalDay,
    workingDays,
} from "../../src/utils/leave-accrual.util.js";

const date = (value: string) => Temporal.PlainDate.from(value);
const monthly = { interval: 1, unit: "MONTH" as const };

describe("leave accrual util", () => {
    it("counts month ends from the anchor, so short months do not shift later periods", () => {
        const anchor = date("2027-01-31");

        expect(accrualPeriodEnd(anchor, 1, monthly).toString()).toBe("2027-02-28");
        expect(accrualPeriodEnd(anchor, 2, monthly).toString()).toBe("2027-03-31");
    });

    it("earns a period on the day it ends and nothing for a partial one", () => {
        const anchor = date("2026-12-05");

        expect(completedAccrualPeriods(anchor, date("2027-01-04"), monthly)).toBe(0);
        expect(completedAccrualPeriods(anchor, date("2027-01-05"), monthly)).toBe(1);
        expect(completedAccrualPeriods(anchor, date("2027-03-10"), monthly)).toBe(3);
    });

    it.each([
        [{ interval: 3, unit: "MONTH" as const }, "2027-03-05", 1],
        [{ interval: 1, unit: "WEEK" as const }, "2026-12-26", 3],
        [{ interval: 14, unit: "DAY" as const }, "2027-01-02", 2],
        [{ interval: 1, unit: "YEAR" as const }, "2028-12-04", 1],
        [{ interval: 1, unit: "YEAR" as const }, "2028-12-05", 2],
    ])("handles %o up to %s", (schedule, until, expected) => {
        expect(completedAccrualPeriods(date("2026-12-05"), date(until), schedule)).toBe(expected);
    });

    it("returns 0 before the anchor", () => {
        expect(completedAccrualPeriods(date("2026-12-05"), date("2026-11-01"), monthly)).toBe(0);
    });

    it("keeps @db.Date values as calendar days and takes local days in Europe/Kyiv", () => {
        expect(dateToDb(date("2026-12-05")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
        expect(dateFromDb(new Date("2026-12-05T00:00:00.000Z")).toString()).toBe("2026-12-05");
        expect(localDate(new Date("2026-12-04T22:30:00.000Z")).toString()).toBe("2026-12-05");
    });

    it("lists Mon–Fri days of an inclusive range", () => {
        expect(workingDays(date("2026-12-11"), date("2026-12-15")).map(String)).toEqual([
            "2026-12-11",
            "2026-12-14",
            "2026-12-15",
        ]);
        expect(workingDays(date("2026-12-12"), date("2026-12-13"))).toEqual([]);
    });

    it("starts a local day at Kyiv midnight", () => {
        expect(startOfLocalDay(date("2026-12-14")).toISOString()).toBe("2026-12-13T22:00:00.000Z");
        expect(startOfLocalDay(date("2027-07-01")).toISOString()).toBe("2027-06-30T21:00:00.000Z");
    });
});
