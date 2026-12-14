import type { InvoiceStatus } from "@prisma/client";

// The only way a status changes. Invoice data is editable while it is a draft.
export const INVOICE_ACTIONS = {
    issue: {
        from: ["Draft"],
        to: "Issued",
        label: "Issue",
        confirm: "The invoice becomes issued and its data can no longer be edited.",
        message: "Invoice issued.",
    },
    pay: {
        from: ["Issued"],
        to: "Paid",
        label: "Mark as paid",
        confirm: "A paid invoice is final: it cannot be edited or cancelled.",
        message: "Invoice paid.",
    },
    cancel: {
        from: ["Draft", "Issued"],
        to: "Cancelled",
        label: "Cancel invoice",
        confirm: "A cancelled invoice is final and cannot be restored.",
        message: "Invoice cancelled.",
    },
} as const satisfies Record<
    string,
    {
        from: readonly InvoiceStatus[];
        to: InvoiceStatus;
        label: string;
        confirm: string;
        message: string;
    }
>;

export type InvoiceAction = keyof typeof INVOICE_ACTIONS;

export const INVOICE_NUMBER_DIGITS = 4;

export const INVOICE_MESSAGES = {
    DEFAULTS_SAVED: "Invoice defaults saved.",
    NUMBERS_TAKEN: "No free invoice number. Change the next number in Settings.",
    LOCKED: "Only a draft invoice can be edited.",
    ACTION: "This action is not available for the invoice status.",
};
