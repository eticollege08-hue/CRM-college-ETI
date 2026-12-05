import type { z } from "zod";
import type {
    leaveRequestCreateSchema,
    leaveRequestListSchema,
    leaveRequestRejectSchema,
} from "./leave-request.schema.js";

export type LeaveRequestCreateInput = z.infer<typeof leaveRequestCreateSchema>;
export type LeaveRequestRejectInput = z.infer<typeof leaveRequestRejectSchema>;
export type LeaveRequestListQuery = z.infer<typeof leaveRequestListSchema>;
