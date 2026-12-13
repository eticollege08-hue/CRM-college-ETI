import { randomUUID } from "node:crypto";
import prisma from "#config/prisma.config.js";
import type { InvoiceInput, InvoiceQuery, sellerSchema } from "./invoice.schema.js";
import type { z } from "zod";

export class InvoiceRepository {
    find(companyId: string, id: string) {
        return prisma.invoice.findFirstOrThrow({ where: { companyId, id } });
    }
    list(companyId: string, { status, page, limit }: InvoiceQuery) {
        const where = { companyId, status };
        return prisma.$transaction(
            [
                prisma.invoice.findMany({
                    where,
                    orderBy: [{ issueDate: "desc" }, { id: "desc" }],
                    skip: (page - 1) * limit,
                    take: limit,
                }),
                prisma.invoice.count({ where }),
            ],
            { isolationLevel: "RepeatableRead" },
        );
    }
    settings(companyId: string) {
        return prisma.company.findUniqueOrThrow({
            where: { id: companyId },
            select: { name: true, invoiceSeller: true },
        });
    }
    setSettings(companyId: string, invoiceSeller: z.infer<typeof sellerSchema>) {
        return prisma.company.update({
            where: { id: companyId },
            data: { invoiceSeller },
            select: { id: true },
        });
    }
    projects(companyId: string) {
        return prisma.project.findMany({
            where: { companyId },
            select: { id: true, title: true },
            orderBy: { title: "asc" },
        });
    }
    save(companyId: string, input: InvoiceInput, id?: string) {
        const { number, status, issueDate, dueDate, projectId, ...details } = input;
        return prisma.$transaction(async (tx) => {
            const project = projectId
                ? await tx.project.findFirstOrThrow({
                      where: { companyId, id: projectId },
                      select: { title: true },
                  })
                : null;
            const data = {
                status,
                issueDate: new Date(issueDate),
                dueDate: new Date(dueDate),
                projectId,
                details: project ? { ...details, project: project.title } : details,
            };
            if (id)
                return tx.invoice.update({ where: { id, companyId }, data: { ...data, number } });
            return tx.invoice.create({
                data: { ...data, companyId, number: number ?? "INV-" + randomUUID() },
            });
        });
    }
}
export const invoiceRepository = new InvoiceRepository();
