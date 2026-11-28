import type { z } from "zod";

import type { payrollCreateSchema, payrollUpdateSchema } from "./payroll.schema.js";

export type PayrollCreateInput = z.infer<typeof payrollCreateSchema>;
export type PayrollUpdateInput = z.infer<typeof payrollUpdateSchema>;
