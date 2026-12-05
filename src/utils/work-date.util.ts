import { dateFromDb, dateToDb, localDate, startOfLocalDay } from "./leave-accrual.util.js";

// A work day belongs to the payroll period that contains the instant the day starts at.
export function workDayStart(workDate: Date): Date {
    return startOfLocalDay(dateFromDb(workDate));
}

// First work date whose day starts at or after `instant`.
export function firstWorkDateFrom(instant: Date): Date {
    const date = localDate(instant);

    return dateToDb(
        startOfLocalDay(date).getTime() < instant.getTime() ? date.add({ days: 1 }) : date,
    );
}

// Prisma filter for work dates whose days start in [from, to).
export function workDatesStartingIn(from: Date, to: Date) {
    return { gte: firstWorkDateFrom(from), lt: firstWorkDateFrom(to) };
}
