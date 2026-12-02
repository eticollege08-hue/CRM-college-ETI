import type { z } from "zod";

import type {
    projectTimeTypeCreateSchema,
    projectTimeTypeMultiplierSchema,
    projectTimeTypeRenameSchema,
} from "./project-time-type.schema.js";

export type ProjectTimeTypeCreateInput = z.infer<typeof projectTimeTypeCreateSchema>;
export type ProjectTimeTypeRenameInput = z.infer<typeof projectTimeTypeRenameSchema>;
export type ProjectTimeTypeMultiplierInput = z.infer<typeof projectTimeTypeMultiplierSchema>;
