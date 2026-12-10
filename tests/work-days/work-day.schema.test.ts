import { describe, expect, it } from "vitest";

import {
    timeEntryUpdateSchema,
    timeLogSchema,
    workDayListSchema,
    workDayRejectSchema,
} from "../../src/modules/work-days/work-day.schema.js";

const log = {
    workDate: "2026-11-27",
    projectId: "66666666-6666-4666-8666-666666666666",
    typeId: "44444444-4444-4444-8444-444444444444",
    time: "07h 17m",
};

describe("work day schemas", () => {
    it("parses the work date as a calendar day and the form time into minutes", () => {
        const parsed = timeLogSchema.parse(log);

        expect(parsed.workDate.toISOString()).toBe("2026-11-27T00:00:00.000Z");
        expect(parsed.time).toBe(437);
        expect(parsed.comment).toBeUndefined();
    });

    it.each([
        ["02h 30m", 150],
        ["2h30m", 150],
        ["1h", 60],
        ["15m", 15],
        [" 00h 01m ", 1],
        ["24h 00m", 1440],
    ])("parses time %s as %i minutes", (time, minutes) => {
        expect(timeLogSchema.parse({ ...log, time }).time).toBe(minutes);
    });

    it.each([150, "150", "", "00h 00m", "24h 01m", "1h 60m", "2.5h", "02:30", "1m 2h", "-1h"])(
        "rejects time %s",
        (time) => {
            expect(timeLogSchema.safeParse({ ...log, time }).success).toBe(false);
        },
    );

    it("trims the comment and rejects an empty one", () => {
        expect(timeLogSchema.parse({ ...log, comment: "  fixes " }).comment).toBe("fixes");
        expect(timeLogSchema.safeParse({ ...log, comment: "  " }).success).toBe(false);
    });

    it("rejects an employee id: time is always logged for the caller", () => {
        const result = timeLogSchema.safeParse({
            ...log,
            employeeId: "22222222-2222-4222-8222-222222222222",
        });

        expect(result.success).toBe(false);
    });

    it("needs at least one field to update and lets the comment be cleared", () => {
        expect(timeEntryUpdateSchema.safeParse({}).success).toBe(false);
        expect(timeEntryUpdateSchema.parse({ comment: null })).toEqual({ comment: null });
        expect(timeEntryUpdateSchema.parse({ time: "1h" })).toEqual({ time: 60 });
    });

    it("rejects review fields and status on update", () => {
        expect(timeEntryUpdateSchema.safeParse({ time: "1h", status: "APPROVED" }).success).toBe(
            false,
        );
    });

    it("requires a rejection reason", () => {
        expect(workDayRejectSchema.safeParse({ rejectionReason: " " }).success).toBe(false);
        expect(workDayRejectSchema.parse({ rejectionReason: " no " })).toEqual({
            rejectionReason: "no",
        });
    });

    it("lists with optional filters and default paging", () => {
        expect(workDayListSchema.parse({})).toEqual({ page: 1, limit: 25 });
        expect(workDayListSchema.parse({ status: "PENDING", page: "2" })).toEqual({
            status: "PENDING",
            page: 2,
            limit: 25,
        });
        expect(workDayListSchema.safeParse({ limit: "101" }).success).toBe(false);
        expect(workDayListSchema.safeParse({ status: "DONE" }).success).toBe(false);
    });
});
