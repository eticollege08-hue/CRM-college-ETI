import { describe, expect, it } from "vitest";

import { generateInvoicePdf } from "../../src/modules/invoices/invoice-pdf.service.js";

import type { InvoicePdfData } from "../../src/modules/invoices/invoice-pdf.types.js";

const party = { name: "Їжак", address: "Київ", email: "office@example.com" };
const item = {
    description: "Послуга",
    quantity: "1",
    unit: "год",
    unitPrice: "11.25",
    taxPercent: "0",
    lineTotal: "11.25",
};
const invoice: InvoicePdfData = {
    number: "TEST-1",
    issueDate: "2026-12-09",
    dueDate: "2026-12-10",
    currency: "UAH",
    status: "Draft",
    client: party,
    seller: { ...party, phone: "123", bankName: "Банк", iban: "IBAN", swift: "SWIFT" },
    items: [item],
    totals: { subtotal: "11.25", discount: "0", tax: "0", total: "11.25" },
};

describe("generateInvoicePdf", () => {
    it("renders a single-page PDF when optional fields are absent", async () => {
        const bytes = (await generateInvoicePdf(invoice)).toString("latin1");
        expect(bytes.startsWith("%PDF-")).toBe(true);
        expect(bytes.trimEnd().endsWith("%%EOF")).toBe(true);
        expect(bytes.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    });
    it("paginates a long invoice with custom fields", async () => {
        const bytes = await generateInvoicePdf({
            ...invoice,
            items: Array.from({ length: 100 }, () => item),
            customFields: [{ label: "Договір", value: "№ 15" }],
        });
        expect(bytes.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThan(1);
    });
});
