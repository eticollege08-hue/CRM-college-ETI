import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

import { generateInvoicePdf } from "../modules/invoices/invoice-pdf.service.js";

import type { InvoicePdfData } from "../modules/invoices/invoice-pdf.types.js";

const directory = resolve("dist/invoice-demo");
await mkdir(directory, { recursive: true });
for (const count of [1, 40]) {
    const invoice: InvoicePdfData = {
        number: "DEMO-" + count,
        issueDate: "2026-12-09",
        dueDate: "2026-12-23",
        status: "Issued",
        currency: "UAH",
        project: "Календар команди",
        seller: {
            name: "Приклад Студія",
            address: "Київ, вул. Прикладна, 1",
            email: "studio@example.com",
            phone: "+380 00 000 0000",
            taxId: "DEMO-001",
            bankName: "Демонстраційний банк",
            iban: "UA-DEMO-ACCOUNT",
            swift: "DEMO-BIC",
        },
        client: {
            name: "Приклад Сервіс",
            address: "Львів, вул. Навчальна, 2",
            email: "client@example.com",
            taxId: "DEMO-002",
        },
        items: Array.from({ length: count }, (_, i) => ({
            description:
                "Етап " +
                (i + 1) +
                ". Налаштування календаря та перевірка відображення подій у профілі працівника.",
            quantity: "2",
            unit: "год",
            unitPrice: "500.00",
            taxPercent: "20",
            lineTotal: "1200.00",
        })),
        totals: {
            subtotal: (count * 1000).toFixed(2),
            discount: "0.00",
            tax: (count * 200).toFixed(2),
            total: (count * 1200).toFixed(2),
        },
        paymentTerms: "Оплата протягом 14 днів.",
        notes: "Демонстраційний документ.",
        customFields: [{ label: "Номер договору", value: "ДГ-12/26" }],
    };
    const path = join(directory, count === 1 ? "invoice.pdf" : "invoice-multipage.pdf");
    await writeFile(path, await generateInvoicePdf(invoice));
    console.log(path);
}
