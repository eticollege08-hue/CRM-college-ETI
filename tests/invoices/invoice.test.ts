import nunjucks from "nunjucks";
import { describe, expect, it, vi } from "vitest";
import { calculateInvoice, InvoiceService } from "../../src/modules/invoices/invoice.service.js";
import {
    defaultsSchema,
    invoiceSchema,
    listSchema,
    saveDefaultsSchema,
} from "../../src/modules/invoices/invoice.schema.js";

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
    it("applies defaults and preserves custom fields", () =>
        expect(invoiceSchema.parse(input)).toMatchObject({
            discountPercent: "0",
            customFields: input.customFields,
        }));
    it("does not accept a status with invoice data", () => {
        expect(invoiceSchema.safeParse({ ...input, status: "Paid" }).success).toBe(false);
    });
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
describe("invoice status flow", () => {
    const stored = (status: string) => ({
        id: "id",
        companyId: "company",
        projectId: null,
        number: "INV-1",
        status,
        issueDate: new Date(input.issueDate),
        dueDate: new Date(input.dueDate),
        details: { items: [item], seller, client, currency: "UAH" },
    });
    const setup = (status: string, saved: object | null = stored(status)) => {
        const repository = {
            find: vi.fn().mockResolvedValue(stored(status)),
            save: vi.fn().mockResolvedValue(saved),
            setStatus: vi.fn().mockResolvedValue(saved),
        };
        return { repository, service: new InvoiceService(repository as never) };
    };

    it("edits a draft", async () => {
        const { service } = setup("Draft");
        await expect(
            service.save("company", invoiceSchema.parse(input), "id"),
        ).resolves.toMatchObject({ status: "Draft" });
    });
    it.each(["Issued", "Paid", "Cancelled"])("does not edit an %s invoice", async (status) => {
        const { repository, service } = setup(status);
        await expect(
            service.save("company", invoiceSchema.parse(input), "id"),
        ).rejects.toMatchObject({ status: 409 });
        expect(repository.save).not.toHaveBeenCalled();
    });
    it("rejects an edit when the status changed concurrently", async () => {
        const { service } = setup("Draft", null);
        await expect(
            service.save("company", invoiceSchema.parse(input), "id"),
        ).rejects.toMatchObject({ status: 409 });
    });
    it.each([
        ["issue", ["Draft"], "Issued"],
        ["pay", ["Issued"], "Paid"],
        ["cancel", ["Draft", "Issued"], "Cancelled"],
    ] as const)("%s moves only from the allowed statuses", async (action, from, to) => {
        const { repository, service } = setup("Draft", stored(to));
        await expect(service.changeStatus("company", "id", action)).resolves.toMatchObject({
            status: to,
        });
        expect(repository.setStatus).toHaveBeenCalledWith("company", "id", from, to);
    });
    it("reports a conflict for an unavailable action", async () => {
        const { service } = setup("Paid", null);
        await expect(service.changeStatus("company", "id", "cancel")).rejects.toMatchObject({
            status: 409,
        });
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
        expect(html).not.toContain('name="status"');
    });
    it("locks a non-draft invoice and shows only its actions", () => {
        const render = (status: string, actions: object[]) =>
            env.render("pages/invoice-form.njk", {
                profile: { roleKey: "OWNER" },
                invoice: { ...input, id: "id", status },
                actions,
            });
        const issued = render("Issued", [{ name: "pay", label: "Mark as paid" }]);
        expect(issued).toContain('data-action="pay"');
        expect(issued).not.toContain('data-action="issue"');
        expect(issued).toContain('class="invoice-lock" disabled');
        expect(render("Draft", [])).not.toContain('class="invoice-lock" disabled');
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

describe("invoice defaults", () => {
    it("provides the built-in set when the company saved nothing", () => {
        expect(defaultsSchema.parse({})).toEqual({
            currency: "USD",
            dueDays: 14,
            taxPercent: "0",
            discountPercent: "0",
            unit: "",
            paymentTerms: "",
            notes: "",
            numberPrefix: "INV-",
        });
    });
    it.each([
        { currency: "usd" },
        { dueDays: -1 },
        { dueDays: 366 },
        { taxPercent: "101" },
        { numberPrefix: "INV <" },
        { nextNumber: 0 },
        { companyId: "other" },
    ])("rejects %o", (patch) => expect(saveDefaultsSchema.safeParse(patch).success).toBe(false));
    it("parses the stored JSON with the company sequence", async () => {
        const service = new InvoiceService({
            settings: vi.fn().mockResolvedValue({
                invoiceDefaults: { currency: "EUR", dueDays: 7 },
                invoiceNextNumber: 12,
            }),
        } as never);
        await expect(service.defaults("company")).resolves.toMatchObject({
            defaults: { currency: "EUR", dueDays: 7, numberPrefix: "INV-" },
            nextNumber: 12,
        });
    });
    it("stores the sequence apart from the other defaults", async () => {
        const setDefaults = vi.fn();
        const service = new InvoiceService({ setDefaults } as never);
        await service.setDefaults("company", saveDefaultsSchema.parse({ nextNumber: 5 }));
        expect(setDefaults).toHaveBeenCalledWith("company", defaultsSchema.parse({}), 5);
    });
});
