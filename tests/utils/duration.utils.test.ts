import { describe, expect, it } from "vitest";

import { formatDuration, parseDuration } from "../../src/utils/duration.util.js";

describe("duration util", () => {
    it.each([
        ["02h 30m", 150],
        ["2h", 120],
        ["45m", 45],
        ["0h 0m", 0],
        ["99h 59m", 5999],
    ])("parses %s as %i minutes", (value, minutes) => {
        expect(parseDuration(value)).toBe(minutes);
    });

    it.each(["", " ", "h", "m", "1h 60m", "120", "100h", "1.5h", "30m 1h", "1 h"])(
        "rejects %j",
        (value) => {
            expect(parseDuration(value)).toBeNull();
        },
    );

    it("formats minutes the way the form shows them", () => {
        expect(formatDuration(150)).toBe("02h 30m");
        expect(formatDuration(5)).toBe("00h 05m");
        expect(formatDuration(1440)).toBe("24h 00m");
    });

    it("round-trips every formatted duration of a day", () => {
        for (let minutes = 0; minutes <= 1440; minutes += 1) {
            expect(parseDuration(formatDuration(minutes))).toBe(minutes);
        }
    });
});
