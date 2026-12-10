import { z } from "zod";

// Without employeeId the balances of the signed-in employee are returned.
export const leaveBalanceListSchema = z.strictObject({
    employeeId: z.uuid().optional(),
});

export const leaveTransactionListSchema = z.strictObject({
    employeeId: z.uuid().optional(),
    timeTypeId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
