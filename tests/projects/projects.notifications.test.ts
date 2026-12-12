import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectNotifications } from "../../src/modules/projects/projects.notifications.js";

import type { Prisma, Project } from "@prisma/client";
import type { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import type { ProjectsRepository } from "../../src/modules/projects/projects.repository.js";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const projectId = "550e8400-e29b-41d4-a716-446655440000";
const actorAccountId = "acc-actor";
const tx = {} as Prisma.TransactionClient;

const project: Project = {
    id: projectId,
    title: "CRM",
    description: "Internal CRM",
    ownerId: "emp-owner",
    budget: null,
    currency: "USD",
    billingType: "HOURLY",
    deadline: null,
    isActive: true,
    status: "ACTIVE",
    isPrivate: false,
    clientName: null,
    clientContact: null,
    companyId,
};

describe("ProjectNotifications", () => {
    const repository = {
        getAccountIds: vi.fn<ProjectsRepository["getAccountIds"]>(),
        getWithDeadlineOn: vi.fn<ProjectsRepository["getWithDeadlineOn"]>(),
    };
    const notifications = { notify: vi.fn<NotificationsService["notify"]>() };
    const service = new ProjectNotifications(
        repository as unknown as ProjectsRepository,
        notifications as unknown as NotificationsService,
    );

    beforeEach(() => {
        vi.resetAllMocks();
        // Every employee's account id is "acc-" plus the employee id; the actor is emp-actor.
        repository.getAccountIds.mockImplementation(async (_companyId, employeeIds) =>
            employeeIds.map((id) => id.replace("emp-", "acc-")),
        );
        notifications.notify.mockResolvedValue({
            created: [{ notificationId: "n1", recipientAccountId: "acc-a" }],
            duplicateRecipientIds: [],
            skippedRecipientIds: [],
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("tells only newly added members and a new owner, in the update transaction", async () => {
        await service.afterUpdate(
            { ownerId: null, status: "ACTIVE", teamIds: ["emp-a"] },
            project,
            ["emp-a", "emp-b", "emp-actor"],
            actorAccountId,
            tx,
        );

        expect(notifications.notify).toHaveBeenCalledTimes(2);
        expect(notifications.notify).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                type: "project.member_added",
                recipientAccountIds: ["acc-b"],
                payload: { projectId },
                targetPath: `/projects/${projectId}`,
            }),
            tx,
        );
        expect(notifications.notify).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                type: "project.owner_assigned",
                recipientAccountIds: ["acc-owner"],
            }),
            tx,
        );
    });

    it("tells the owner and team about a status change, but not the person who made it", async () => {
        await service.afterUpdate(
            { ownerId: "emp-owner", status: "ACTIVE", teamIds: ["emp-a", "emp-actor"] },
            { ...project, status: "ON_HOLD", isActive: false },
            undefined,
            actorAccountId,
            tx,
        );

        expect(notifications.notify).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                type: "project.status_changed",
                payload: { projectId, status: "ON_HOLD" },
                title: "CRM: On hold",
                recipientAccountIds: ["acc-a", "acc-owner"],
            }),
            tx,
        );
    });

    it("sends nothing when nothing people care about changed", async () => {
        await service.afterUpdate(
            { ownerId: "emp-owner", status: "ACTIVE", teamIds: ["emp-a"] },
            project,
            ["emp-a"],
            actorAccountId,
            tx,
        );

        expect(notifications.notify).not.toHaveBeenCalled();
    });

    it("does not notify the creator about their own project", async () => {
        await service.afterCreate(
            { ...project, ownerId: "emp-actor" },
            ["emp-actor"],
            actorAccountId,
            tx,
        );

        expect(notifications.notify).not.toHaveBeenCalled();
    });

    it("reminds the team of deadlines a week ahead, the day before and on the day", async () => {
        vi.useFakeTimers({ now: new Date("2026-12-12T10:00:00.000Z"), toFake: ["Date"] });
        repository.getWithDeadlineOn.mockResolvedValue([
            {
                id: projectId,
                title: "CRM",
                companyId,
                deadline: new Date("2026-12-13T00:00:00.000Z"),
                ownerId: "emp-owner",
                memberships: [{ employeeId: "emp-a" }, { employeeId: "emp-owner" }],
            },
        ]);

        await expect(service.remindDeadlines()).resolves.toBe(1);

        expect(repository.getWithDeadlineOn).toHaveBeenCalledWith([
            new Date("2026-12-19T00:00:00.000Z"),
            new Date("2026-12-13T00:00:00.000Z"),
            new Date("2026-12-12T00:00:00.000Z"),
        ]);
        expect(notifications.notify).toHaveBeenCalledExactlyOnceWith({
            companyId,
            recipientAccountIds: ["acc-a", "acc-owner"],
            type: "project.deadline_approaching",
            payload: { projectId, deadline: "2026-12-13", daysLeft: 1 },
            title: "CRM: deadline tomorrow",
            body: "The project deadline is 2026-12-13.",
            targetPath: `/projects/${projectId}`,
            deduplicationKey: `project-deadline:${projectId}:2026-12-13:1`,
        });
    });
});
