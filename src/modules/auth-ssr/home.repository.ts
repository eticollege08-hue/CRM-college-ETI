import prisma from "#config/prisma.config.js";
import { projectVisibility } from "#modules/projects/projects.repository.js";

import type { ProjectViewer } from "#modules/projects/projects.repository.js";
import type { Role } from "@prisma/client";

export class HomeRepository {
    async overview(companyId: string, viewer: ProjectViewer) {
        const inbox = { companyId, recipientAccountId: viewer.accountId };
        const active = { companyId, isActive: true, ...projectVisibility(viewer) };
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

    // Pending leave this employee may decide, by the rule of LeaveRequestService: direct
    // subordinates, and for an OWNER also employees without a manager. Never their own.
    async leaveReviewCount(companyId: string, reviewer: { employeeId: string; role: Role }) {
        return await prisma.employeeLeaveRequest.count({
            where: {
                companyId,
                status: "PENDING",
                employeeId: { not: reviewer.employeeId },
                balance: {
                    employee: {
                        OR: [
                            { managers: { some: { employeeId: reviewer.employeeId } } },
                            ...(reviewer.role === "OWNER" ? [{ managers: { none: {} } }] : []),
                        ],
                    },
                },
            },
        });
    }
}

export const homeRepository = new HomeRepository();
