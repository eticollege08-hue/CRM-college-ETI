import { Temporal } from "@js-temporal/polyfill";

import { dateToDb } from "#utils/leave-accrual.util.js";

import type { workDayService } from "#modules/work-days/work-day.service.js";

export type TimesheetDay = Awaited<ReturnType<typeof workDayService.listPeriod>>[number];

// Draft and submitted days are both "reported" on the page; nothing is "billed" yet.
const STATUS_KEYS = {
    DRAFT: "reported",
    PENDING: "reported",
    APPROVED: "approved",
    REJECTED: "rejected",
} as const;

const SATURDAY = 6;

type Cell = { minutes: number; status: (typeof STATUS_KEYS)[keyof typeof STATUS_KEYS] | null };

export function formatHours(minutes: number) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!rest) return `${hours}h`;
    return hours ? `${hours}h ${rest}m` : `${rest}m`;
}

const emptyCells = (count: number): Cell[] =>
    Array.from({ length: count }, () => ({ minutes: 0, status: null }));
const sum = (cells: Cell[]) => cells.reduce((total, cell) => total + cell.minutes, 0);
const present = (cells: Cell[]) => ({
    cells: cells.map((cell) => ({
        ...cell,
        text: cell.minutes ? formatHours(cell.minutes) : "",
    })),
    total: formatHours(sum(cells)),
});

export function buildTimesheetGrid({
    days,
    first,
    today,
    hidden,
    chosen = [],
    onlyProjects = [],
}: {
    days: TimesheetDay[];
    first: Temporal.PlainDate;
    today: Temporal.PlainDate;
    hidden: readonly string[];
    chosen?: { id: string; name: string; position: string | null }[];
    onlyProjects?: readonly string[];
}) {
    const format = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
    const dates = Array.from({ length: first.daysInMonth }, (_, index) => {
        const date = first.add({ days: index });
        return {
            key: date.toString(),
            number: String(date.day).padStart(2, "0"),
            weekday: format.format(dateToDb(date)),
            weekend: date.dayOfWeek >= SATURDAY,
            monday: date.dayOfWeek === 1,
            today: Temporal.PlainDate.compare(date, today) === 0,
        };
    });
    const columns = new Map(dates.map((date, index) => [date.key, index]));

    const people = new Map<
        string,
        {
            id: string;
            name: string;
            position: string | null;
            cells: Cell[];
            projects: Map<string, { title: string; cells: Cell[] }>;
        }
    >();
    for (const { id, name, position } of chosen) {
        const cells = emptyCells(dates.length);
        people.set(id, { id, name, position, cells, projects: new Map() });
    }
    const details: Record<string, object[]> = {};
    const totals = emptyCells(dates.length);

    for (const day of days) {
        const column = columns.get(day.workDate);
        const status = STATUS_KEYS[day.status];
        // A project filter narrows the entries, so every total counts only those projects.
        const entries = onlyProjects.length
            ? day.entries.filter((entry) => onlyProjects.includes(entry.projectId))
            : day.entries;
        if (column === undefined || entries.length === 0 || hidden.includes(status)) continue;

        let person = people.get(day.employeeId);
        if (!person) {
            person = {
                id: day.employeeId,
                name: day.employeeName ?? "Unnamed employee",
                position: day.employeePosition,
                cells: emptyCells(dates.length),
                projects: new Map(),
            };
            people.set(day.employeeId, person);
        }

        for (const entry of entries) {
            let project = person.projects.get(entry.projectId);
            if (!project) {
                project = { title: entry.projectTitle, cells: emptyCells(dates.length) };
                person.projects.set(entry.projectId, project);
            }
            for (const cell of [person.cells[column], project.cells[column], totals[column]]) {
                cell.minutes += entry.minutes;
            }
            // A day has one status, so its employee and project cells share it.
            person.cells[column].status = status;
            project.cells[column].status = status;
        }

        details[`${day.employeeId}|${day.workDate}`] = entries.map((entry) => ({
            project: entry.projectTitle,
            comment: entry.comment,
            time: formatHours(entry.minutes),
            type: entry.typeName,
            reviewedBy: day.status === "APPROVED" ? day.reviewerName : null,
            reviewedAt: day.status === "APPROVED" ? day.reviewedAt?.toISOString() : null,
            rejectionReason: day.rejectionReason,
        }));
    }

    const weeks = dates.reduce<{ days: number; minutes: number }[]>((result, date, index) => {
        if (index === 0 || date.monday) result.push({ days: 0, minutes: 0 });
        const week = result[result.length - 1];
        week.days += 1;
        week.minutes += totals[index].minutes;
        return result;
    }, []);

    return {
        days: dates,
        rows: [...people.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((person) => ({
                id: person.id,
                name: person.name,
                position: person.position,
                ...present(person.cells),
                projects: [...person.projects.values()]
                    .sort((a, b) => a.title.localeCompare(b.title))
                    .map((project) => ({ title: project.title, ...present(project.cells) })),
            })),
        daily: present(totals),
        weeks: weeks.map((week) => ({ days: week.days, text: formatHours(week.minutes) })),
        details,
    };
}
