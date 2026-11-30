import { z } from "zod";

import { PAYROLL_START_DAYS_MAX_COUNT } from "./payroll-settings.constants.js";

export const payrollSettingsUpdateSchema = z.strictObject({
    // Days of the month a period starts on; 29–31 fall on a shorter month's last day.
    startDays: z
        .array(z.number().int().min(1).max(31))
        .min(1)
        .max(PAYROLL_START_DAYS_MAX_COUNT)
        .refine((days) => new Set(days).size === days.length, {
            message: "Start days must not repeat",
        }),
});
