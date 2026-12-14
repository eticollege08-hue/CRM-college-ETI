interface InvoiceParty {
    name: string;
    address: string;
    email: string;
    taxId?: string;
}

export interface InvoicePdfData {
    number: string;
    issueDate: string;
    dueDate: string;
    currency: string;
    discountPercent?: string;
    status: "Draft" | "Issued" | "Paid" | "Cancelled";
    seller: InvoiceParty & {
        phone: string;
        bankName: string;
        iban: string;
        swift: string;
    };
    client: InvoiceParty;
    project?: string;
    // Decimal values are supplied by the invoice service at display precision.
    items: readonly {
        description: string;
        quantity: string;
        unit: string;
        unitPrice: string;
        taxPercent: string;
        lineTotal: string;
    }[];
    totals: { subtotal: string; discount: string; tax: string; total: string };
    paymentTerms?: string;
    notes?: string;
    customFields?: readonly { label: string; value: string }[];
}
