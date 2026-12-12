import { notificationsService } from "#modules/notifications/notifications.service.js";
import { dateFromDb, dateToDb, todayLocal } from "#utils/leave-accrual.util.js";

import { PROJECT_DEADLINE_REMINDER_DAYS, PROJECT_STATUS_LABELS } from "./projects.constants.js";
import { projectsRepository } from "./projects.repository.js";

import type { Prisma, Project, ProjectStatus } from "@prisma/client";
import type { NotificationsService } from "#modules/notifications/notifications.service.js";
import type { ProjectsRepository } from "./projects.repository.js";

// What a project looked like before an update, to notify only about what changed.
export type ProjectNotificationState = {
    ownerId: string | null;
    status: ProjectStatus;
    teamIds: string[];
};

const targetPath = (projectId: string) => `/projects/${projectId}`;

// Project events for the people they concern. Nobody is told about their own change.
export class ProjectNotifications {
    constructor(
        private readonly repository: ProjectsRepository = projectsRepository,
        private readonly notifications: NotificationsService = notificationsService,
    ) {}

    async afterCreate(
        project: Project,
        teamIds: string[],
        actorAccountId: string,
        tx: Prisma.TransactionClient,
    ) {
        await this.membersAdded(project, teamIds, actorAccountId, tx);
        if (project.ownerId) await this.ownerAssigned(project, actorAccountId, tx);
    }

    async afterUpdate(
        before: ProjectNotificationState,
        project: Project,
        teamIds: string[] | undefined,
        actorAccountId: string,
        tx: Prisma.TransactionClient,
    ) {
        if (teamIds) {
            const previous = new Set(before.teamIds);
            await this.membersAdded(
                project,
                teamIds.filter((id) => !previous.has(id)),
                actorAccountId,
                tx,
            );
        }
        if (project.ownerId && project.ownerId !== before.ownerId) {
            await this.ownerAssigned(project, actorAccountId, tx);
        }
        if (project.status !== before.status) {
            const people = [
                ...new Set([
                    ...(teamIds ?? before.teamIds),
                    ...(project.ownerId ? [project.ownerId] : []),
                ]),
            ];
            await this.send(project, people, actorAccountId, tx, {
                type: "project.status_changed",
                payload: { projectId: project.id, status: project.status },
                title: `${project.title}: ${PROJECT_STATUS_LABELS[project.status]}`,
                body: `The project status changed from ${PROJECT_STATUS_LABELS[before.status]} to ${PROJECT_STATUS_LABELS[project.status]}.`,
            });
        }
    }

    // Daily: reminds the owner and team a week before, the day before and on the deadline day.
    // The deduplication key makes a second run on the same day a no-op.
    async remindDeadlines() {
        const today = todayLocal();
        const days = new Map(
            PROJECT_DEADLINE_REMINDER_DAYS.map((daysLeft) => [
                today.add({ days: daysLeft }).toString(),
                daysLeft,
            ]),
        );
        const projects = await this.repository.getWithDeadlineOn(
            PROJECT_DEADLINE_REMINDER_DAYS.map((daysLeft) =>
                dateToDb(today.add({ days: daysLeft })),
            ),
        );

        let sent = 0;
        for (const project of projects) {
            if (!project.deadline) continue;
            const deadline = dateFromDb(project.deadline).toString();
            const daysLeft = days.get(deadline);
            if (daysLeft === undefined) continue;
            const people = [
                ...new Set([
                    ...project.memberships.map(({ employeeId }) => employeeId),
                    ...(project.ownerId ? [project.ownerId] : []),
                ]),
            ];
            const recipients = await this.repository.getAccountIds(project.companyId, people);
            if (!recipients.length) continue;
            const when =
                daysLeft === 0 ? "today" : daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
            const result = await this.notifications.notify({
                companyId: project.companyId,
                recipientAccountIds: recipients,
                type: "project.deadline_approaching",
                payload: { projectId: project.id, deadline, daysLeft },
                title: `${project.title}: deadline ${when}`,
                body: `The project deadline is ${deadline}.`,
                targetPath: targetPath(project.id),
                deduplicationKey: `project-deadline:${project.id}:${deadline}:${daysLeft}`,
            });
            sent += result.created.length;
        }
        return sent;
    }

    private async membersAdded(
        project: Project,
        employeeIds: string[],
        actorAccountId: string,
        tx: Prisma.TransactionClient,
    ) {
        await this.send(project, employeeIds, actorAccountId, tx, {
            type: "project.member_added",
            payload: { projectId: project.id },
            title: `You were added to ${project.title}`,
            body: "You are now on the project team and can log time on it.",
        });
    }

    private async ownerAssigned(
        project: Project,
        actorAccountId: string,
        tx: Prisma.TransactionClient,
    ) {
        if (!project.ownerId) return;
        await this.send(project, [project.ownerId], actorAccountId, tx, {
            type: "project.owner_assigned",
            payload: { projectId: project.id },
            title: `You are the owner of ${project.title}`,
            body: "You were assigned as the project owner.",
        });
    }

    private async send(
        project: Project,
        employeeIds: string[],
        actorAccountId: string,
        tx: Prisma.TransactionClient,
        message:
            | {
                  type: "project.member_added" | "project.owner_assigned";
                  payload: { projectId: string };
                  title: string;
                  body: string;
              }
            | {
                  type: "project.status_changed";
                  payload: { projectId: string; status: ProjectStatus };
                  title: string;
                  body: string;
              },
    ) {
        const recipients = (
            await this.repository.getAccountIds(project.companyId, employeeIds, tx)
        ).filter((id) => id !== actorAccountId);
        if (!recipients.length) return;
        await this.notifications.notify(
            {
                companyId: project.companyId,
                recipientAccountIds: recipients,
                targetPath: targetPath(project.id),
                ...message,
            },
            tx,
        );
    }
}

export const projectNotifications = new ProjectNotifications();
