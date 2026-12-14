import { Temporal } from "@js-temporal/polyfill";

import {
    dateFromDb,
    dateToDb,
    localDate,
    startOfLocalDay,
    todayLocal,
} from "./leave-accrual.util.js";
import { WORKING_HOURS_PER_DAY } from "./working-hours.util.js";

// A payroll is one calendar month: [first day, first day of the next month), stored as @db.Date.
export type PayrollMonth = { periodStart: Date; periodEnd: Date; workingHours: number };

const SATURDAY = 6;

function monthOf(date: Temporal.PlainDate): PayrollMonth {
    const start = date.with({ day: 1 });
    const end = start.add({ months: 1 });
    let days = 0;
    for (let day = start; Temporal.PlainDate.compare(day, end) < 0; day = day.add({ days: 1 })) {
        if (day.dayOfWeek < SATURDAY) days++;
    }

    // Mon–Fri × 8; public holidays are not excluded.
    return {
        periodStart: dateToDb(start),
        periodEnd: dateToDb(end),
        workingHours: days * WORKING_HOURS_PER_DAY,
    };
}

// Month of a calendar day as Prisma returns it (@db.Date, UTC midnight).
export function payrollMonthOfDate(date: Date): PayrollMonth {
    return monthOf(dateFromDb(date));
}

// Month of an instant (e.g. an adjustment's effectiveAt) in the working time zone.
export function payrollMonthOfInstant(instant: Date): PayrollMonth {
    return monthOf(localDate(instant));
}

export function currentPayrollMonth(): PayrollMonth {
    return monthOf(todayLocal());
}

// Instants bounding the month in the working time zone, for timestamptz columns.
export function payrollMonthInstants({
    periodStart,
    periodEnd,
}: Pick<PayrollMonth, "periodStart" | "periodEnd">) {
    return {
        from: startOfLocalDay(dateFromDb(periodStart)),
        to: startOfLocalDay(dateFromDb(periodEnd)),
    };
}

// True when the month has fully ended in the working time zone.
export function hasPayrollMonthEnded({ periodEnd }: Pick<PayrollMonth, "periodEnd">) {
    return Temporal.PlainDate.compare(dateFromDb(periodEnd), todayLocal()) <= 0;
}
