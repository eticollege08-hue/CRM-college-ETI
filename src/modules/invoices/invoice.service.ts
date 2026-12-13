import { Prisma } from "@prisma/client";
import { invoiceRepository } from "./invoice.repository.js";
import { detailsSchema, sellerSchema } from "./invoice.schema.js";
import type { Invoice } from "@prisma/client";
import type { InvoiceInput, InvoiceQuery, pricingSchema } from "./invoice.schema.js";
import type { z } from "zod";

const money = (n: Prisma.Decimal) => n.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export function calculateInvoice(input: z.infer<typeof pricingSchema>) {
    let subtotal = new Prisma.Decimal(0),
        discount = new Prisma.Decimal(0),
        tax = new Prisma.Decimal(0);
    const items = input.items.map((item) => {
        const base = money(new Prisma.Decimal(item.quantity).times(item.unitPrice));
        const reduction = money(base.times(input.discountPercent).div(100));
        const net = base.minus(reduction);
        const vat = money(net.times(item.taxPercent).div(100));
        subtotal = subtotal.plus(base);
        discount = discount.plus(reduction);
        tax = tax.plus(vat);
        return { ...item, lineTotal: net.plus(vat).toFixed(2) };
    });
    return {
        items,
        totals: {
            subtotal: subtotal.toFixed(2),
            discount: discount.toFixed(2),
            tax: tax.toFixed(2),
            total: subtotal.minus(discount).plus(tax).toFixed(2),
        },
    };
}
function present(record: Invoice) {
    const { details, issueDate, dueDate, id, number, status, projectId } = record;
    const data = detailsSchema.parse(details);
    return {
        id,
        number,
        status,
        projectId,
        ...data,
        ...calculateInvoice(data),
        issueDate: issueDate.toISOString().slice(0, 10),
        dueDate: dueDate.toISOString().slice(0, 10),
    };
}
export class InvoiceService {
    constructor(private readonly repository = invoiceRepository) {}
    async get(companyId: string, id: string) {
        return present(await this.repository.find(companyId, id));
    }
    async save(companyId: string, input: InvoiceInput, id?: string) {
        return present(await this.repository.save(companyId, input, id));
    }
    async list(companyId: string, query: InvoiceQuery) {
        const [records, count] = await this.repository.list(companyId, query);
        return {
            invoices: records.map((row) => {
                const { id, number, client, issueDate, dueDate, currency, status, totals } =
                    present(row);
                return {
                    id,
                    number,
                    client: client.name,
                    issueDate,
                    dueDate,
                    currency,
                    status,
                    total: totals.total,
                };
            }),
            count,
            page: query.page,
            limit: query.limit,
        };
    }
    projects(companyId: string) {
        return this.repository.projects(companyId);
    }
    setSettings(companyId: string, seller: z.infer<typeof sellerSchema>) {
        return this.repository.setSettings(companyId, seller);
    }
    async settings(companyId: string) {
        const company = await this.repository.settings(companyId);
        return company.invoiceSeller
            ? sellerSchema.parse(company.invoiceSeller)
            : { name: company.name };
    }
}
export const invoiceService = new InvoiceService();
