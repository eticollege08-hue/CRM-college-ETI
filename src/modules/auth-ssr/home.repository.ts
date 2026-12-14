import prisma from "#config/prisma.config.js";

export class HomeRepository {
    async overview(companyId: string, recipientAccountId: string) {
        const inbox = { companyId, recipientAccountId };
        const active = { companyId, isActive: true };
        const [employees, projects, deadlines, unread, activity] = await Promise.all([
            prisma.employee.count({ where: { companyId, deletedAt: null } }),
            prisma.project.count({ where: active }),
            prisma.project.findMany({
                where: { ...active, deadline: { not: null } },
                select: { id: true, title: true, deadline: true },
                orderBy: [{ deadline: "asc" }, { id: "asc" }],
            }),
            prisma.notification.count({ where: { ...inbox, readAt: null } }),
            prisma.notification.findMany({
                where: inbox,
                select: { title: true, body: true, createdAt: true },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 3,
            }),
        ]);
        return { employees, projects, deadlines, unread, activity };
    }
}

export const homeRepository = new HomeRepository();
