import type { Currency, FinancialAdjustmentType, Prisma } from "@prisma/client";
import type { z } from "zod";

import type { payrollEntryListSchema } from "./payroll-entry.schema.js";

export type PayrollEntryListQuery = z.infer<typeof payrollEntryListSchema>;

export type PayrollPeriod = {
    id: string;
    periodStart: Date;
    periodEnd: Date;
    workingHours: number;
};

export type ApprovedTime = {
    id: string;
    employeeId: string;
    typeId: string;
    workDate: Date;
    minutes: number;
};

// Approved paid leave to count: the Mon–Fri days of the request with the policy snapshot.
export type PaidLeave = {
    leaveRequestId: string;
    employeeId: string;
    timeTypeId: string;
    typeName: string;
    payMultiplier: Prisma.Decimal;
    days: Date[];
};

export type AdjustmentToLink = {
    id: string;
    employeeId: string;
    currency: Currency;
    effectiveAt: Date;
};

export type LinkedAdjustment = {
    type: FinancialAdjustmentType;
    amount: Prisma.Decimal;
};
