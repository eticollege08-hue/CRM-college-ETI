// Duration as the time form shows it: "02h 30m", "2h", "45m". Minutes of an hour stay below 60,
// so one duration has exactly one spelling apart from zero padding and spaces.
const DURATION_PATTERN = /^(?:(\d{1,2})h)?\s*(?:(\d{1,2})m)?$/;

export function parseDuration(value: string): number | null {
    const match = DURATION_PATTERN.exec(value.trim());
    if (!match || (match[1] === undefined && match[2] === undefined)) {
        return null;
    }

    const hours = Number(match[1] ?? 0);
    const minutes = Number(match[2] ?? 0);

    return minutes < 60 ? hours * 60 + minutes : null;
}

export function formatDuration(totalMinutes: number): string {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m`;
}
