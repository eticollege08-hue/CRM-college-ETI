import { LeaveRequestStatus } from "@prisma/client";
import { z } from "zod";

// Requests are always for the signed-in employee; dates are whole days, both inclusive.
export const leaveRequestCreateSchema = z.strictObject({
    timeTypeId: z.uuid(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    comment: z.string().trim().min(1).max(1000).optional(),
});

export const leaveRequestRejectSchema = z.strictObject({
    rejectionReason: z.string().trim().min(1).max(1000),
});

export const leaveRequestListSchema = z.strictObject({
    employeeId: z.uuid().optional(),
    status: z.enum(LeaveRequestStatus).optional(),
    // Requests that share at least one day with [from, to].
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});
