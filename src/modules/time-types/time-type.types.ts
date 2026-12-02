import type { z } from "zod";

import type { timeTypeCreateSchema, timeTypeUpdateSchema } from "./time-type.schema.js";

export type TimeTypeCreateInput = z.infer<typeof timeTypeCreateSchema>;
export type TimeTypeUpdateInput = z.infer<typeof timeTypeUpdateSchema>;
