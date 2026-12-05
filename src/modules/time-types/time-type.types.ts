import type { z } from "zod";

import type { leavePolicyUpdateSchema, timeTypeUpdateSchema } from "./time-type.schema.js";

export type TimeTypeUpdateInput = z.infer<typeof timeTypeUpdateSchema>;
export type LeavePolicyUpdateInput = z.infer<typeof leavePolicyUpdateSchema>;
