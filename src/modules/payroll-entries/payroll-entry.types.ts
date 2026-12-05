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
