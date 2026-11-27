import type { z } from "zod";

import type {
    financialAdjustmentCreateSchema,
    financialAdjustmentListSchema,
} from "./financial-adjustment.schema.js";

export type FinancialAdjustmentCreateInput = z.infer<typeof financialAdjustmentCreateSchema>;
export type FinancialAdjustmentListQuery = z.infer<typeof financialAdjustmentListSchema>;
