import type { z } from "zod";

import type {
    timeEntryUpdateSchema,
    timeLogSchema,
    workDayListSchema,
    workDayRejectSchema,
} from "./work-day.schema.js";

export type TimeLogInput = z.infer<typeof timeLogSchema>;
export type TimeEntryUpdateInput = z.infer<typeof timeEntryUpdateSchema>;
export type WorkDayRejectInput = z.infer<typeof workDayRejectSchema>;
export type WorkDayListQuery = z.infer<typeof workDayListSchema>;
