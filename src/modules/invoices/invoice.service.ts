import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import { ApiError } from "#utils/error.util.js";

import { INVOICE_ACTIONS, INVOICE_MESSAGES } from "./invoice.constants.js";
import { invoiceRepository } from "./invoice.repository.js";
import { defaultsSchema, detailsSchema, sellerSchema } from "./invoice.schema.js";
import type { ProjectViewer } from "#modules/projects/projects.repository.js";
import type { Invoice } from "@prisma/client";
import type { InvoiceAction } from "./invoice.constants.js";
import type {
    InvoiceInput,
    InvoiceQuery,
    pricingSchema,
    SaveInvoiceDefaults,
} from "./invoice.schema.js";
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
const conflict = (message: string) =>
    new ApiError(HttpStatus.CONFLICT, message, [{ field: "status", message }]);

export class InvoiceService {
    constructor(private readonly repository = invoiceRepository) {}
    async get(companyId: string, id: string) {
        return present(await this.repository.find(companyId, id));
    }
    async save(companyId: string, input: InvoiceInput, id?: string) {
        const current = id ? await this.repository.find(companyId, id) : undefined;
        if (current && current.status !== "Draft") throw conflict(INVOICE_MESSAGES.LOCKED);
        const saved = await this.repository.save(companyId, input, id);
        // Null means the invoice left the draft status after the check above.
        if (!saved) throw conflict(INVOICE_MESSAGES.LOCKED);
        return present(saved);
    }
    async changeStatus(companyId: string, id: string, action: InvoiceAction) {
        const { from, to } = INVOICE_ACTIONS[action];
        // A foreign or missing invoice is 404, not a conflict.
        await this.repository.find(companyId, id);
        const saved = await this.repository.setStatus(companyId, id, from, to);
        if (!saved) throw conflict(INVOICE_MESSAGES.ACTION);
        return present(saved);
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
    projects(companyId: string, viewer: ProjectViewer, selectedId?: string | null) {
        return this.repository.projects(companyId, viewer, selectedId);
    }
    setSettings(companyId: string, seller: z.infer<typeof sellerSchema>) {
        return this.repository.setSettings(companyId, seller);
    }
    async defaults(companyId: string) {
        const company = await this.repository.settings(companyId);
        return {
            defaults: defaultsSchema.parse(company.invoiceDefaults ?? {}),
            nextNumber: company.invoiceNextNumber,
        };
    }
    async setDefaults(companyId: string, { nextNumber, ...defaults }: SaveInvoiceDefaults) {
        await this.repository.setDefaults(companyId, defaults, nextNumber);
    }
    async settings(companyId: string) {
        const company = await this.repository.settings(companyId);
        return company.invoiceSeller
            ? sellerSchema.parse(company.invoiceSeller)
            : { name: company.name };
    }
}
export const invoiceService = new InvoiceService();
