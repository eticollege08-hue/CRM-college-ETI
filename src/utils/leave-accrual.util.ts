import { Temporal } from "@js-temporal/polyfill";

import { WORKING_TIME_ZONE } from "./working-hours.util.js";

import type { LeaveAccrualUnit } from "@prisma/client";

export type AccrualSchedule = { interval: number; unit: LeaveAccrualUnit };

const DURATION_FIELD = {
    DAY: "days",
    WEEK: "weeks",
    MONTH: "months",
    YEAR: "years",
} as const satisfies Record<LeaveAccrualUnit, string>;

// Prisma returns @db.Date columns as UTC midnight.
export function dateFromDb(value: Date): Temporal.PlainDate {
    return Temporal.PlainDate.from(value.toISOString().slice(0, 10));
}

export function dateToDb(date: Temporal.PlainDate): Date {
    return new Date(`${date.toString()}T00:00:00.000Z`);
}

// Calendar day of an instant in the zone the company works in.
export function localDate(instant: Date): Temporal.PlainDate {
    return Temporal.Instant.fromEpochMilliseconds(instant.getTime())
        .toZonedDateTimeISO(WORKING_TIME_ZONE)
        .toPlainDate();
}

export function todayLocal(): Temporal.PlainDate {
    return Temporal.Now.plainDateISO(WORKING_TIME_ZONE);
}

// End of the n-th period, always counted from the anchor: Jan 31 + 1 month is Feb 28 and
// + 2 months is Mar 31, so short months never shift the later periods.
export function accrualPeriodEnd(
    anchor: Temporal.PlainDate,
    periods: number,
    schedule: AccrualSchedule,
): Temporal.PlainDate {
    return anchor.add({ [DURATION_FIELD[schedule.unit]]: periods * schedule.interval });
}

function roughUnitsBetween(
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
    unit: LeaveAccrualUnit,
) {
    if (unit === "YEAR") return to.year - from.year;
    if (unit === "MONTH") return (to.year - from.year) * 12 + (to.month - from.month);
    const days = from.until(to, { largestUnit: "days" }).days;

    return unit === "WEEK" ? Math.floor(days / 7) : days;
}

// Number of whole periods that have ended on or before `until`; a period is earned on the day
// it ends, a partial period earns nothing.
export function completedAccrualPeriods(
    anchor: Temporal.PlainDate,
    until: Temporal.PlainDate,
    schedule: AccrualSchedule,
): number {
    if (Temporal.PlainDate.compare(until, anchor) <= 0) return 0;

    const fits = (periods: number) =>
        Temporal.PlainDate.compare(accrualPeriodEnd(anchor, periods, schedule), until) <= 0;
    let periods = Math.max(
        0,
        Math.floor(roughUnitsBetween(anchor, until, schedule.unit) / schedule.interval),
    );
    while (periods > 0 && !fits(periods)) periods--;
    while (fits(periods + 1)) periods++;

    return periods;
}

const SATURDAY = 6;

// Mon–Fri days of [from, to], both inclusive. Public holidays are not excluded.
export function workingDays(from: Temporal.PlainDate, to: Temporal.PlainDate) {
    const days: Temporal.PlainDate[] = [];
    for (let day = from; Temporal.PlainDate.compare(day, to) <= 0; day = day.add({ days: 1 })) {
        if (day.dayOfWeek < SATURDAY) days.push(day);
    }

    return days;
}

// Mon–Fri days of [from, to] that fall in the given calendar year; a request crossing New Year
// counts its days in each year separately.
export function workingDaysInYear(from: Temporal.PlainDate, to: Temporal.PlainDate, year: number) {
    const start = maxDate(from, Temporal.PlainDate.from({ year, month: 1, day: 1 }));
    const end = minDate(to, Temporal.PlainDate.from({ year, month: 12, day: 31 }));

    return Temporal.PlainDate.compare(start, end) > 0 ? 0 : workingDays(start, end).length;
}

// Instant the calendar day starts at in the working time zone.
export function startOfLocalDay(date: Temporal.PlainDate): Date {
    return new Date(date.toZonedDateTime({ timeZone: WORKING_TIME_ZONE }).epochMilliseconds);
}

export function minDate(a: Temporal.PlainDate, b: Temporal.PlainDate) {
    return Temporal.PlainDate.compare(a, b) <= 0 ? a : b;
}

export function maxDate(a: Temporal.PlainDate, b: Temporal.PlainDate) {
    return Temporal.PlainDate.compare(a, b) >= 0 ? a : b;
}
