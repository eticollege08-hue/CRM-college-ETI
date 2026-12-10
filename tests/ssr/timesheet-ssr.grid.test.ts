import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it, vi } from "vitest";

import {
    buildTimesheetGrid,
    formatHours,
} from "../../src/modules/timesheet-ssr/timesheet-ssr.grid.js";

import type { TimesheetDay } from "../../src/modules/timesheet-ssr/timesheet-ssr.grid.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

// 1 June 2026 is a Monday.
const first = Temporal.PlainDate.from("2026-06-01");
const day = (
    workDate: string,
    status: TimesheetDay["status"],
    entries: [string, number][],
    employeeId = "e1",
) =>
    ({
        employeeId,
        employeeName: employeeId === "e1" ? "Alex" : "Taylor",
        employeePosition: null,
        reviewerName: "Owner",
        workDate,
        status,
        reviewedAt: new Date("2026-06-10T10:00:00.000Z"),
        rejectionReason: null,
        entries: entries.map(([projectId, minutes]) => ({
            projectId,
            projectTitle: projectId.toUpperCase(),
            minutes,
            typeName: "Work",
            comment: null,
        })),
    }) as unknown as TimesheetDay;

const build = (days: TimesheetDay[], hidden: string[] = []) =>
    buildTimesheetGrid({ days, first, today: first, hidden });

describe("timesheet grid", () => {
    it("groups hours by employee and project and totals days, weeks and the month", () => {
        const grid = build([
            day("2026-06-01", "APPROVED", [
                ["crm", 90],
                ["site", 30],
            ]),
            day("2026-06-08", "PENDING", [["crm", 60]]),
            day("2026-06-01", "DRAFT", [["crm", 45]], "e2"),
        ]);

        expect(grid.rows.map(({ name, total }) => [name, total])).toEqual([
            ["Alex", "3h"],
            ["Taylor", "45m"],
        ]);
        expect(grid.rows[0].projects.map(({ title, total }) => [title, total])).toEqual([
            ["CRM", "2h 30m"],
            ["SITE", "30m"],
        ]);
        expect(grid.rows[0].cells[0]).toEqual({ minutes: 120, status: "approved", text: "2h" });
        expect(grid.rows[0].cells[7].status).toBe("reported");
        expect(grid.daily.cells[0].text).toBe("2h 45m");
        expect(grid.daily.total).toBe("3h 45m");
        expect(grid.weeks.map(({ days, text }) => [days, text]).slice(0, 2)).toEqual([
            [7, "2h 45m"],
            [7, "1h"],
        ]);
        expect(grid.weeks.reduce((total, week) => total + week.days, 0)).toBe(30);
    });

    it("leaves hidden statuses out of rows, totals and details", () => {
        const grid = build(
            [
                day("2026-06-01", "APPROVED", [["crm", 60]]),
                day("2026-06-02", "REJECTED", [["crm", 30]]),
            ],
            ["approved"],
        );

        expect(grid.daily.total).toBe("30m");
        expect(Object.keys(grid.details)).toEqual(["e1|2026-06-02"]);
    });

    it("counts only the hours of chosen projects", () => {
        const grid = buildTimesheetGrid({
            days: [
                day("2026-06-01", "APPROVED", [
                    ["crm", 60],
                    ["site", 30],
                ]),
                day("2026-06-02", "APPROVED", [["site", 45]]),
            ],
            first,
            today: first,
            hidden: [],
            onlyProjects: ["crm"],
        });

        expect(grid.daily.total).toBe("1h");
        expect(grid.rows[0].projects.map(({ title }) => title)).toEqual(["CRM"]);
        expect(Object.keys(grid.details)).toEqual(["e1|2026-06-01"]);
    });

    it("names a reviewer only for approved days", () => {
        const grid = build([
            day("2026-06-01", "APPROVED", [["crm", 60]]),
            day("2026-06-02", "PENDING", [["crm", 60]]),
        ]);

        expect(grid.details["e1|2026-06-01"]).toMatchObject([{ reviewedBy: "Owner" }]);
        expect(grid.details["e1|2026-06-02"]).toMatchObject([
            { reviewedBy: null, reviewedAt: null },
        ]);
    });

    it("formats hours without decimals", () => {
        expect([0, 15, 60, 135].map(formatHours)).toEqual(["0h", "15m", "1h", "2h 15m"]);
    });
});
