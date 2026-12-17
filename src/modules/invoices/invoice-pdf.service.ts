import PdfPrinter from "pdfmake";
import fontFiles from "pdfmake/build/vfs_fonts.js";

import type { Content, TDocumentDefinitions } from "pdfmake/interfaces.js";
import type { InvoicePdfData } from "./invoice-pdf.types.js";

const printer = new PdfPrinter({
    Roboto: {
        normal: Buffer.from(fontFiles["Roboto-Regular.ttf"], "base64"),
        bold: Buffer.from(fontFiles["Roboto-Medium.ttf"], "base64"),
    },
});

export async function generateInvoicePdf(invoice: InvoicePdfData): Promise<Buffer> {
    const { seller, client, totals } = invoice;
    const heading = (text: string): Content => ({ text, style: "section" });
    const party = (title: string, data: InvoicePdfData["client"]): Content[] => [
        heading(title),
        { text: data.name, bold: true },
        data.address,
        data.email,
        ...(data.taxId ? ["Tax ID / VAT: " + data.taxId] : []),
    ];
    const summary = [
        ["Subtotal", totals.subtotal],
        [
            invoice.discountPercent ? "Discount (" + invoice.discountPercent + "%)" : "Discount",
            totals.discount,
        ],
        ["Tax", totals.tax],
        ["Total", totals.total],
    ];
    const definition: TDocumentDefinitions = {
        info: { title: "Invoice " + invoice.number },
        pageSize: "A4",
        pageBreakBefore: (node, following) => node.style === "section" && following.length === 0,
        pageMargins: [38, 40, 38, 44],
        defaultStyle: { font: "Roboto", fontSize: 10, color: "#213543", lineHeight: 1.18 },
        styles: { section: { bold: true, color: "#175F67", fontSize: 12, margin: [0, 12, 0, 4] } },
        footer: (page, pages) => ({
            text: page + " / " + pages,
            alignment: "right",
            margin: [0, 8, 38, 0],
            fontSize: 8,
        }),
        content: [
            { text: "Invoice " + invoice.number, fontSize: 24, bold: true },
            {
                text: invoice.status + "   ·   " + invoice.currency,
                color: "#175F67",
                margin: [0, 4, 0, 8],
            },
            "Issue date: " + invoice.issueDate + "     Due date: " + invoice.dueDate,
            ...(invoice.project ? ["Project: " + invoice.project] : []),
            {
                columns: [
                    { stack: [...party("Seller", seller), seller.phone] },
                    { stack: party("Bill to", client) },
                ],
                columnGap: 24,
            },
            heading("Bank details"),
            seller.bankName,
            "IBAN: " + seller.iban,
            "SWIFT: " + seller.swift,
            heading("Line items"),
            {
                fontSize: 9,
                layout: "lightHorizontalLines",
                table: {
                    headerRows: 1,
                    widths: ["*", 36, 42, 63, 39, 68],
                    body: [
                        ["Description", "Qty", "Unit", "Unit price", "Tax %", "Line total"].map(
                            (text) => ({ text, bold: true, fillColor: "#E1EFEF" }),
                        ),
                        ...invoice.items.map((item) => [
                            item.description,
                            item.quantity,
                            item.unit,
                            item.unitPrice,
                            item.taxPercent,
                            item.lineTotal,
                        ]),
                    ],
                },
            },
            {
                margin: [0, 12, 0, 0],
                columns: [
                    { text: "", width: "*" },
                    {
                        width: 225,
                        layout: "noBorders",
                        table: {
                            widths: ["auto", "*"],
                            body: summary.map(([label, value]) => [
                                { text: label, bold: label === "Total" },
                                {
                                    text: value + " " + invoice.currency,
                                    alignment: "right",
                                    bold: label === "Total",
                                },
                            ]),
                        },
                    },
                ],
            },
            ...(invoice.paymentTerms ? [heading("Payment terms"), invoice.paymentTerms] : []),
            ...(invoice.notes ? [heading("Notes"), invoice.notes] : []),
            ...(invoice.customFields ?? []).map((field) => ({
                unbreakable: field.label.length + field.value.length <= 200,
                stack: [heading(field.label), field.value],
            })),
        ],
    };
    const document = printer.createPdfKitDocument(definition);
    const chunks: Buffer[] = [];
    return new Promise<Buffer>((resolve, reject) => {
        document.on("data", (chunk: Buffer) => chunks.push(chunk));
        document.once("error", reject);
        document.once("end", () => resolve(Buffer.concat(chunks)));
        document.end();
    });
}
