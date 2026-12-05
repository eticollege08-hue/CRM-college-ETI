import type { z } from "zod";
import type { leaveBalanceListSchema, leaveTransactionListSchema } from "./leave-balance.schema.js";

export type LeaveBalanceListQuery = z.infer<typeof leaveBalanceListSchema>;
export type LeaveTransactionListQuery = z.infer<typeof leaveTransactionListSchema>;
