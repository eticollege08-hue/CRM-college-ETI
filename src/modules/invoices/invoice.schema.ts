import { z } from "zod";

const text = z.string().trim().min(1).max(300);
const note = z.string().trim().max(2000);
const price = z
    .string()
    .regex(/^\d{1,8}(\.\d{1,2})?$/)
    .refine((value) => Number(value) > 0, "Must be positive.");
const percent = z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/)
    .refine((value) => Number(value) <= 100, "Maximum is 100%.");
const party = z.strictObject({
    name: text,
    address: text,
    email: z.email().max(254),
    taxId: text.optional(),
});
export const sellerSchema = party.extend({
    taxId: text,
    bankName: text,
    iban: text,
    swift: text,
    phone: text,
});
// What a new invoice is prefilled with. Every field has a default, so {} is the built-in set.
export const defaultsSchema = z.strictObject({
    currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .default("USD"),
    dueDays: z.number().int().min(0).max(365).default(14),
    taxPercent: percent.default("0"),
    discountPercent: percent.default("0"),
    unit: z.string().trim().max(300).default(""),
    paymentTerms: note.default(""),
    notes: note.default(""),
    numberPrefix: z
        .string()
        .trim()
        .max(20)
        .regex(/^[A-Za-z0-9._/-]*$/, "Use letters, digits and . _ / - only.")
        .default("INV-"),
});
export const saveDefaultsSchema = defaultsSchema.extend({
    // Sent only when the user changes it, so saving other fields never rewinds the sequence.
    nextNumber: z.number().int().min(1).max(999999999).optional(),
});
export const statusSchema = z.enum(["Draft", "Issued", "Paid", "Cancelled"]);
export const pricingSchema = z.strictObject({
    items: z
        .array(
            z.strictObject({
                description: z.string().trim().min(1).max(1500),
                quantity: price,
                unit: text,
                unitPrice: price,
                taxPercent: percent,
            }),
        )
        .min(1)
        .max(200),
    discountPercent: percent.default("0"),
});
export const detailsSchema = pricingSchema.extend({
    currency: z.string().regex(/^[A-Z]{3}$/),
    seller: sellerSchema,
    client: party,
    project: z.string().optional(),
    paymentTerms: note.optional(),
    notes: note.optional(),
    customFields: z
        .array(z.strictObject({ label: text, value: note.min(1) }))
        .max(50)
        .default([]),
});
export const invoiceSchema = detailsSchema
    .omit({ project: true })
    .extend({
        number: z.string().trim().min(1).max(64).optional(),
        issueDate: z.iso.date(),
        dueDate: z.iso.date(),
        projectId: z.uuid().nullable().default(null),
    })
    .refine((data) => data.dueDate >= data.issueDate, {
        path: ["dueDate"],
        message: "Due date must be on or after issue date.",
    });
export const listSchema = z.strictObject({
    status: z
        .union([statusSchema, z.literal("")])
        .optional()
        .transform((value) => value || undefined),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type InvoiceInput = z.infer<typeof invoiceSchema>;
export type InvoiceQuery = z.infer<typeof listSchema>;
export type InvoiceDefaults = z.infer<typeof defaultsSchema>;
export type SaveInvoiceDefaults = z.infer<typeof saveDefaultsSchema>;
