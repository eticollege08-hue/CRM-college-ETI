import type { z } from "zod";

import type { payrollSettingsUpdateSchema } from "./payroll-settings.schema.js";

export type PayrollSettingsUpdateInput = z.infer<typeof payrollSettingsUpdateSchema>;
