import { describe, expect, it } from "vitest";

import {
    firstWorkDateFrom,
    workDatesStartingIn,
    workDayStart,
} from "../../src/utils/work-date.util.js";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("work date util", () => {
    it("starts a work day at Kyiv midnight, across the DST change", () => {
        expect(workDayStart(date("2026-11-27")).toISOString()).toBe("2026-11-26T22:00:00.000Z");
        expect(workDayStart(date("2026-07-01")).toISOString()).toBe("2026-06-30T21:00:00.000Z");
    });

    it("maps an instant to the first work day starting at or after it", () => {
        // Exactly Kyiv midnight of Nov 27.
        expect(firstWorkDateFrom(new Date("2026-11-26T22:00:00.000Z"))).toEqual(date("2026-11-27"));
        // One millisecond later the Nov 27 day has already started.
        expect(firstWorkDateFrom(new Date("2026-11-26T22:00:00.001Z"))).toEqual(date("2026-11-28"));
    });

    it("selects the work days whose start lies in [from, to)", () => {
        expect(
            workDatesStartingIn(
                new Date("2026-10-31T22:00:00.000Z"),
                new Date("2026-11-15T22:00:00.000Z"),
            ),
        ).toEqual({ gte: date("2026-11-01"), lt: date("2026-11-16") });
    });
});
