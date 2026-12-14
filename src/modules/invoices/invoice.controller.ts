import { getAuthUser } from "#utils/auth-user.util.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { invoiceService, calculateInvoice } from "./invoice.service.js";
import { HttpStatus } from "#constants/http-status.constants.js";
import { generateInvoicePdf } from "./invoice-pdf.service.js";
import { listSchema } from "./invoice.schema.js";
import { INVOICE_ACTIONS } from "./invoice.constants.js";

import type { Request, Response } from "express";
import type { InvoiceAction } from "./invoice.constants.js";

export class InvoiceController {
    constructor(private readonly service = invoiceService) {
        this.list = this.list.bind(this);
        this.get = this.get.bind(this);
        this.create = this.create.bind(this);
        this.update = this.update.bind(this);
        this.quote = this.quote.bind(this);
        this.settings = this.settings.bind(this);
        this.saveSettings = this.saveSettings.bind(this);
        this.pdf = this.pdf.bind(this);
        this.listPage = this.listPage.bind(this);
        this.formPage = this.formPage.bind(this);
    }
    async list(req: Request, res: Response) {
        res.json({
            success: true,
            ...(await this.service.list(getAuthUser(req).companyId, listSchema.parse(req.query))),
        });
    }
    async get(req: Request, res: Response) {
        res.json({
            success: true,
            invoice: await this.service.get(
                getAuthUser(req).companyId,
                uuidSchema.parse(req.params).id,
            ),
        });
    }
    async create(req: Request, res: Response) {
        const invoice = await this.service.save(getAuthUser(req).companyId, req.body);
        res.status(HttpStatus.CREATED).json({
            success: true,
            message: "Invoice created.",
            invoice,
        });
    }
    async update(req: Request, res: Response) {
        const invoice = await this.service.save(
            getAuthUser(req).companyId,
            req.body,
            uuidSchema.parse(req.params).id,
        );
        res.json({ success: true, message: "Invoice updated.", invoice });
    }
    changeStatus(action: InvoiceAction) {
        return async (req: Request, res: Response) => {
            const invoice = await this.service.changeStatus(
                getAuthUser(req).companyId,
                uuidSchema.parse(req.params).id,
                action,
            );
            res.json({ success: true, message: INVOICE_ACTIONS[action].message, invoice });
        };
    }
    quote(req: Request, res: Response) {
        res.json({ success: true, ...calculateInvoice(req.body) });
    }
    async settings(req: Request, res: Response) {
        res.json({
            success: true,
            seller: await this.service.settings(getAuthUser(req).companyId),
        });
    }
    async saveSettings(req: Request, res: Response) {
        await this.service.setSettings(getAuthUser(req).companyId, req.body);
        res.json({ success: true, message: "Seller defaults saved." });
    }
    async pdf(req: Request, res: Response) {
        const invoice = await this.service.get(
            getAuthUser(req).companyId,
            uuidSchema.parse(req.params).id,
        );
        const disposition = req.query.download === "1" ? "attachment" : "inline";
        res.set("Cache-Control", "private, no-store")
            .set("Content-Disposition", disposition + '; filename="invoice-' + invoice.id + '.pdf"')
            .type("pdf")
            .send(await generateInvoicePdf(invoice));
    }
    async listPage(req: Request, res: Response) {
        const { userId, companyId } = getAuthUser(req);
        const query = listSchema.parse(req.query);
        const [profile, data] = await Promise.all([
            authPageService.getProfilePageData(userId),
            this.service.list(companyId, query),
        ]);
        res.render("pages/invoices", {
            ...profile,
            ...data,
            status: query.status,
            pages: Math.ceil(data.count / query.limit),
            activePage: "invoices",
            css: "invoices",
            js: "",
        });
    }
    async formPage(req: Request, res: Response) {
        const { userId, role, companyId } = getAuthUser(req);
        const [profile, seller, invoice] = await Promise.all([
            authPageService.getProfilePageData(userId),
            this.service.settings(companyId),
            req.params.id ? this.service.get(companyId, uuidSchema.parse(req.params).id) : null,
        ]);
        const projects = await this.service.projects(
            companyId,
            { accountId: userId, role },
            invoice?.projectId,
        );
        res.render("pages/invoice-form", {
            ...profile,
            projects,
            seller: invoice?.seller ?? seller,
            invoice,
            actions: Object.entries(INVOICE_ACTIONS)
                .filter(([, { from }]) => from.some((status: string) => status === invoice?.status))
                .map(([name, { label, confirm }]) => ({ name, label, confirm })),
            today: new Date().toISOString().slice(0, 10),
            activePage: "invoices",
            css: "invoices",
            js: "invoice-form",
        });
    }
}
export const invoiceController = new InvoiceController();
