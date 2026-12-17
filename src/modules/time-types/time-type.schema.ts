import { z } from "zod";

import {
    LEAVE_ACCRUAL_INTERVAL_MAX,
    LEAVE_DAYS_MAX,
    TIME_TYPE_MESSAGES,
    TIME_TYPE_MULTIPLIER_MAX,
} from "./time-type.constants.js";

export const timeTypeNameSchema = z.string().trim().min(1).max(100);

const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const leaveDaysSchema = z
    .number()
    .finite()
    .min(0)
    .max(LEAVE_DAYS_MAX)
    .refine(twoDecimals, { message: "Days must have at most 2 decimal places" });

export const timeTypeMultiplierSchema = z
    .number()
    .finite()
    .min(0)
    .max(TIME_TYPE_MULTIPLIER_MAX)
    // Tolerates float noise such as 0.1 + 0.2 while rejecting a third decimal place.
    .refine(twoDecimals, { message: "Multiplier must have at most 2 decimal places" });

// type and codeName are fixed once a type exists; types themselves come only from the seed.
export const timeTypeUpdateSchema = z
    .strictObject({
        name: timeTypeNameSchema.optional(),
        isActive: z.boolean().optional(),
        defaultMultiplier: timeTypeMultiplierSchema.optional(),
    })
    .refine(
        (value) =>
            value.name !== undefined ||
            value.isActive !== undefined ||
            value.defaultMultiplier !== undefined,
        { message: TIME_TYPE_MESSAGES.NO_CHANGES },
    );

// Partial: the service merges it with the current policy and checks the result as a whole.
// The frontend's CUSTOM interval is sent as a number of DAY units.
export const leavePolicyUpdateSchema = z
    .strictObject({
        hasBalance: z.boolean().optional(),
        initialGrant: leaveDaysSchema.optional(),
        accrualAmount: leaveDaysSchema.optional(),
        accrualInterval: z
            .number()
            .int()
            .min(1)
            .max(LEAVE_ACCRUAL_INTERVAL_MAX)
            .nullable()
            .optional(),
        accrualUnit: z.enum(["DAY", "WEEK", "MONTH", "YEAR"]).nullable().optional(),
        allowNegativeBalance: z.boolean().optional(),
        isPaid: z.boolean().optional(),
        payMultiplier: timeTypeMultiplierSchema.optional(),
        // Days per calendar year for a type without a balance; null removes the limit.
        yearlyLimit: leaveDaysSchema
            .refine((value) => value > 0, { message: "yearlyLimit must be above 0" })
            .nullable()
            .optional(),
    })
    .refine((value) => Object.values(value).some((field) => field !== undefined), {
        message: TIME_TYPE_MESSAGES.LEAVE_POLICY_NO_CHANGES,
    });
