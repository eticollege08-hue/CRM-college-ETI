import type { z } from "zod";

import type {
    projectCreateSchema,
    projectDeleteSchema,
    projectUpdateSchema,
} from "./projects.schema.js";

export type ProjectCreateInput = z.infer<typeof projectCreateSchema>;
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;
export type ProjectDeleteInput = z.infer<typeof projectDeleteSchema>;

// What reaches the repository: the legacy isActive flag is already turned into a status.
export type ProjectWriteUpdate = Omit<ProjectUpdateInput, "isActive">;
