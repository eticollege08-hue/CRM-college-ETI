import nunjucks from "nunjucks";
import { describe, expect, it } from "vitest";
import { calculateInvoice } from "../../src/modules/invoices/invoice.service.js";
import { invoiceSchema, listSchema } from "../../src/modules/invoices/invoice.schema.js";

const item = {
    description: "Support",
    quantity: "2.5",
    unit: "hour",
    unitPrice: "10.10",
    taxPercent: "20",
};
const client = { name: "Client", address: "Kyiv", email: "client@example.com" };
const seller = {
    ...client,
    phone: "123",
    bankName: "Bank",
    iban: "IBAN",
    swift: "SWIFT",
    taxId: "VAT",
};
const input = {
    items: [item],
    seller,
    client,
    issueDate: "2026-12-13",
    dueDate: "2026-12-13",
    currency: "UAH",
    customFields: [{ label: "Reference", value: "A-1" }],
};
describe("invoice calculations and validation", () => {
    it("rounds a percentage discount before calculating line tax", () => {
        expect(calculateInvoice({ items: [item], discountPercent: "10" })).toMatchObject({
            items: [{ lineTotal: "27.26" }],
            totals: { subtotal: "25.25", discount: "2.53", tax: "4.54", total: "27.26" },
        });
    });
    it("applies a full discount to multiple lines", () => {
        expect(calculateInvoice({ items: [item, item], discountPercent: "100" }).totals).toEqual({
            subtotal: "50.50",
            discount: "50.50",
            tax: "0.00",
            total: "0.00",
        });
    });
    it("defaults to Draft and preserves custom fields", () =>
        expect(invoiceSchema.parse(input)).toMatchObject({
            status: "Draft",
            discountPercent: "0",
            customFields: input.customFields,
        }));
    it.each([
        { dueDate: "2026-12-12" },
        { issueDate: "2026-02-31" },
        { companyId: "other" },
        { items: [] },
        { items: [{ ...item, quantity: "0" }] },
        { items: [{ ...item, unitPrice: "-1" }] },
        { discountPercent: "101" },
    ])("rejects invalid invoice data %o", (patch) =>
        expect(invoiceSchema.strict().safeParse({ ...input, ...patch }).success).toBe(false),
    );
    it("supports the All statuses filter and bounds pagination", () => {
        expect(listSchema.parse({ status: "" }).status).toBeUndefined();
        expect(listSchema.safeParse({ limit: 101 }).success).toBe(false);
    });
});
describe("invoice pages", () => {
    const env = nunjucks.configure("src/views", { autoescape: true });
    it("renders the create form with company defaults and a line item", () => {
        const html = env.render("pages/invoice-form.njk", {
            profile: { roleKey: "OWNER" },
            seller,
            today: input.issueDate,
        });
        expect(html).toContain('data-party="seller"');
        expect(html).toContain('value="IBAN"');
        expect(html).toContain('id="save-seller"');
        expect(html).toContain("data-item");
    });
    it("renders status-filtered pagination", () => {
        expect(
            env.render("pages/invoices.njk", {
                profile: { roleKey: "MANAGER" },
                page: 1,
                pages: 2,
                limit: 20,
                status: "Issued",
            }),
        ).toContain("page=2&limit=20&status=Issued");
    });
});
