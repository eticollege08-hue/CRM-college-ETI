import { randomUUID } from "node:crypto";
import prisma from "#config/prisma.config.js";
import { projectVisibility } from "#modules/projects/projects.repository.js";
import type { ProjectViewer } from "#modules/projects/projects.repository.js";
import type { InvoiceInput, InvoiceQuery, sellerSchema } from "./invoice.schema.js";
import type { InvoiceStatus } from "@prisma/client";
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
    // The project already on the invoice stays listed, so saving does not silently drop it.
    projects(companyId: string, viewer: ProjectViewer, selectedId?: string | null) {
        const visible = projectVisibility(viewer);
        return prisma.project.findMany({
            where: {
                companyId,
                ...(selectedId ? { OR: [{ id: selectedId }, visible] } : visible),
            },
            select: { id: true, title: true },
            orderBy: { title: "asc" },
        });
    }
    // Moves the status only from one of `from`; returns null otherwise.
    async setStatus(
        companyId: string,
        id: string,
        from: readonly InvoiceStatus[],
        status: InvoiceStatus,
    ) {
        const { count } = await prisma.invoice.updateMany({
            where: { id, companyId, status: { in: [...from] } },
            data: { status },
        });
        return count ? this.find(companyId, id) : null;
    }
    // An existing invoice is updated only while it is a draft; returns null otherwise.
    save(companyId: string, input: InvoiceInput, id?: string) {
        const { number, issueDate, dueDate, projectId, ...details } = input;
        return prisma.$transaction(async (tx) => {
            const project = projectId
                ? await tx.project.findFirstOrThrow({
                      where: { companyId, id: projectId },
                      select: { title: true },
                  })
                : null;
            const data = {
                issueDate: new Date(issueDate),
                dueDate: new Date(dueDate),
                projectId,
                details: project ? { ...details, project: project.title } : details,
            };
            if (id) {
                const { count } = await tx.invoice.updateMany({
                    where: { id, companyId, status: "Draft" },
                    data: { ...data, number },
                });
                return count ? tx.invoice.findFirstOrThrow({ where: { id, companyId } }) : null;
            }
            return tx.invoice.create({
                data: { ...data, companyId, number: number ?? "INV-" + randomUUID() },
            });
        });
    }
}
export const invoiceRepository = new InvoiceRepository();
