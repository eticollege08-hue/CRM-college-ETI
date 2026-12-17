import { z } from "zod";

export const PROJECT_STATUSES = ["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"] as const;
export const PROJECT_BILLING_TYPES = ["HOURLY", "MONTHLY", "FIXED", "NON_BILLABLE"] as const;
export const PROJECT_CURRENCIES = ["USD", "EUR", "UAH"] as const;

// Empty client fields from a form mean "not set".
const optionalText = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .transform((value) => (value === "" ? null : value));

const projectSettingsFields = {
    currency: z.enum(PROJECT_CURRENCIES),
    billingType: z.enum(PROJECT_BILLING_TYPES),
    status: z.enum(PROJECT_STATUSES),
    isPrivate: z.boolean(),
    clientName: optionalText(120).nullable(),
    clientContact: optionalText(200).nullable(),
};

export const projectCreateSchema = z.strictObject({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(1000),
    ownerId: z.uuid(),
    budget: z
        .string()
        .trim()
        .regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/)
        .optional(),
    deadline: z.iso.date().optional(),
    links: z
        .array(
            z
                .url()
                .max(2048)
                .refine((value) => /^https?:\/\//i.test(value)),
        )
        .max(20),
    teamIds: z
        .array(z.uuid())
        .max(200)
        .refine((ids) => new Set(ids).size === ids.length),
    currency: projectSettingsFields.currency.default("USD"),
    billingType: projectSettingsFields.billingType.default("HOURLY"),
    status: projectSettingsFields.status.default("ACTIVE"),
    isPrivate: projectSettingsFields.isPrivate.default(false),
    clientName: projectSettingsFields.clientName.optional(),
    clientContact: projectSettingsFields.clientContact.optional(),
});

export const projectUpdateSchema = z
    .strictObject({
        title: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().min(1).max(1000).optional(),
        ownerId: z.uuid().nullable().optional(),
        budget: z
            .string()
            .trim()
            .regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/)
            .nullable()
            .optional(),
        deadline: z.iso.date().nullable().optional(),
        links: z
            .array(
                z
                    .url()
                    .max(2048)
                    .refine((value) => /^https?:\/\//i.test(value)),
            )
            .max(20)
            .optional(),
        teamIds: z
            .array(z.uuid())
            .max(200)
            .refine((ids) => new Set(ids).size === ids.length)
            .optional(),
        // Kept for the Enable/Disable button: true is ACTIVE, false is ON_HOLD.
        isActive: z.boolean().optional(),
        currency: projectSettingsFields.currency.optional(),
        billingType: projectSettingsFields.billingType.optional(),
        status: projectSettingsFields.status.optional(),
        isPrivate: projectSettingsFields.isPrivate.optional(),
        clientName: projectSettingsFields.clientName.optional(),
        clientContact: projectSettingsFields.clientContact.optional(),
    })
    .refine((data) => Object.keys(data).length > 0)
    .refine((data) => data.isActive === undefined || data.status === undefined, {
        message: "Send either status or isActive, not both",
        path: ["status"],
    });

export const projectDeleteSchema = z.strictObject({
    confirmName: z.string().trim().min(1),
});
