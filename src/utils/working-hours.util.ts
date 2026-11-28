import { Temporal } from "@js-temporal/polyfill";

// Companies have no time zone of their own yet; calendar days are taken in this zone.
export const WORKING_TIME_ZONE = "Europe/Kyiv";
export const WORKING_HOURS_PER_DAY = 8;

const SATURDAY = 6;

function toZoned(instant: Date) {
    return Temporal.Instant.fromEpochMilliseconds(instant.getTime()).toZonedDateTimeISO(
        WORKING_TIME_ZONE,
    );
}

// Counts Mon–Fri days touched by the half-open [start, end): a period ending exactly at local
// midnight does not include that day. Public holidays are not excluded.
export function countWorkingHours(start: Date, end: Date): number {
    if (end <= start) return 0;

    const endZoned = toZoned(end);
    const endsAtMidnight = endZoned.toPlainTime().equals(Temporal.PlainTime.from("00:00"));
    const lastExclusive = endsAtMidnight
        ? endZoned.toPlainDate()
        : endZoned.toPlainDate().add({ days: 1 });

    let days = 0;
    for (
        let day = toZoned(start).toPlainDate();
        Temporal.PlainDate.compare(day, lastExclusive) < 0;
        day = day.add({ days: 1 })
    ) {
        if (day.dayOfWeek < SATURDAY) days++;
    }

    return days * WORKING_HOURS_PER_DAY;
}
