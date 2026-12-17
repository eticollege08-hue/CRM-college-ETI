import type { z } from "zod";

import type {
    projectTimeTypeCreateSchema,
    projectTimeTypeMultiplierSchema,
} from "./project-time-type.schema.js";

export type ProjectTimeTypeCreateInput = z.infer<typeof projectTimeTypeCreateSchema>;
export type ProjectTimeTypeMultiplierInput = z.infer<typeof projectTimeTypeMultiplierSchema>;
