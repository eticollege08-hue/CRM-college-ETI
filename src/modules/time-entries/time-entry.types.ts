import type { z } from "zod";

import type {
    timeEntryCreateSchema,
    timeEntryListSchema,
    timeEntryRejectSchema,
    timeEntryUpdateSchema,
} from "./time-entry.schema.js";

export type TimeEntryCreateInput = z.infer<typeof timeEntryCreateSchema>;
export type TimeEntryUpdateInput = z.infer<typeof timeEntryUpdateSchema>;
export type TimeEntryRejectInput = z.infer<typeof timeEntryRejectSchema>;
export type TimeEntryListQuery = z.infer<typeof timeEntryListSchema>;
