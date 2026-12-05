import type { z } from "zod";

import type { timeTypeUpdateSchema } from "./time-type.schema.js";

export type TimeTypeUpdateInput = z.infer<typeof timeTypeUpdateSchema>;
