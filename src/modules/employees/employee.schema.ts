import { Buffer } from "node:buffer";
import { z } from "zod";

import { salaryAmountSchema, salaryCurrencySchema } from "#modules/salaries/salary.schema.js";

const optionalTextSchema = z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value.length > 0 ? value : null));

export const employeeUpdateSchema = z
    .strictObject({
        managerId: z.uuid().nullable().optional(),
        projectIds: z.array(z.uuid()).max(200).optional(),
        certifications: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
        experience: z.number().nonnegative().max(100).optional(),
        fullName: z.string().trim().min(1).max(150).optional(),
        position: optionalTextSchema.optional(),
        // OWNER and HR only. Moves leave accrual only for balances that never accrued a period.
        hireDate: z.iso
            .date()
            .transform((value) => new Date(`${value}T00:00:00.000Z`))
            .optional(),
    })
    .refine((data) => Object.keys(data).length > 0);

export const employeeCreateSchema = z.strictObject({
    email: z
        .email()
        .max(254)
        .transform((value) => value.toLowerCase()),
    password: z
        .string()
        .min(1)
        .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is too long."),
    role: z.enum(["OWNER", "WORKER", "HR", "MANAGER", "RECRUITER"]).default("WORKER"),
    fullName: z.string().trim().min(1).max(150).optional(),
    phoneNumber: z.string().trim().max(40).optional(),
    position: optionalTextSchema.optional(),
    managerId: z.uuid().optional(),
    experience: z.number().nonnegative().max(100).optional(),
    // The first salary version, from the hire date; later changes go to /salaries.
    salary: salaryAmountSchema.optional(),
    currency: salaryCurrencySchema.default("USD"),
    // Anchors leave accrual; defaults to today (Europe/Kyiv).
    hireDate: z.iso.date().optional(),
});
export const employeeListSchema = z.strictObject({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    position: z.string().trim().min(1).max(100).optional(),
    teamId: z.uuid().optional(),
    projectId: z.uuid().optional(),
});
export const dismissalSchema = z.strictObject({
    replacementManagerId: z.uuid().nullable().optional(),
});
