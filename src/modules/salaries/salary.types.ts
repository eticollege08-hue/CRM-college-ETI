import type { z } from "zod";

import type { salaryCreateSchema, salaryReplaceSchema } from "./salary.schema.js";

export type SalaryCreateInput = z.infer<typeof salaryCreateSchema>;
export type SalaryReplaceInput = z.infer<typeof salaryReplaceSchema>;
