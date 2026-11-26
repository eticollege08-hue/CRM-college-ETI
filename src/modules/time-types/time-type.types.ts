import type { z } from "zod";

import type {
    timeTypeCreateSchema,
    timeTypeMultiplierSchema,
    timeTypeRenameSchema,
} from "./time-type.schema.js";

export type TimeTypeCreateInput = z.infer<typeof timeTypeCreateSchema>;
export type TimeTypeRenameInput = z.infer<typeof timeTypeRenameSchema>;
export type TimeTypeMultiplierInput = z.infer<typeof timeTypeMultiplierSchema>;
