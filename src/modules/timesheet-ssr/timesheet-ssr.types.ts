import type { z } from "zod";

import type { timesheetQuerySchema } from "./timesheet-ssr.schema.js";

export type TimesheetQuery = z.infer<typeof timesheetQuerySchema>;
