import { beforeEach, describe, expect, it, vi } from "vitest";

import { PROJECT_MESSAGES } from "../../src/modules/projects/projects.constants.js";
import { ProjectsService } from "../../src/modules/projects/projects.service.js";

import type { Prisma } from "@prisma/client";
import type { ProjectNotifications } from "../../src/modules/projects/projects.notifications.js";
import type { ProjectsRepository } from "../../src/modules/projects/projects.repository.js";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const project = {
    id: "550e8400-e29b-41d4-a716-446655440000",
    title: "CRM",
    description: "Internal CRM project",
    isActive: true,
    status: "ACTIVE" as const,
    currency: "USD" as const,
    billingType: "HOURLY" as const,
    isPrivate: false,
    clientName: null,
    clientContact: null,
    ownerId: null,
    budget: null,
    deadline: null,
    memberships: [],
    companyId,
};
const actor = { accountId: "550e8400-e29b-41d4-a716-4466554400a1", role: "MANAGER" as const };
const tx = {} as Prisma.TransactionClient;
const ownerId = "550e8400-e29b-41d4-a716-446655440001";
const teamId = "550e8400-e29b-41d4-a716-446655440002";
const input = {
    title: project.title,
    description: project.description,
    ownerId,
    budget: "100",
    links: [],
    teamIds: [teamId],
    currency: "EUR" as const,
    billingType: "MONTHLY" as const,
    status: "ACTIVE" as const,
    isPrivate: false,
};

describe("ProjectsService", () => {
    const repository = {
        create: vi.fn<ProjectsRepository["create"]>(),
        getAll: vi.fn<ProjectsRepository["getAll"]>(),
        getById: vi.fn<ProjectsRepository["getById"]>(),
        getAssignableEmployeeIds: vi.fn<ProjectsRepository["getAssignableEmployeeIds"]>(),
        update: vi.fn<ProjectsRepository["update"]>(),
        delete: vi.fn<ProjectsRepository["delete"]>(),
        transaction: vi.fn<ProjectsRepository["transaction"]>(),
        getTeamIds: vi.fn<ProjectsRepository["getTeamIds"]>(),
    };
    const notifications = {
        afterCreate: vi.fn<ProjectNotifications["afterCreate"]>(),
        afterUpdate: vi.fn<ProjectNotifications["afterUpdate"]>(),
    };
    const service = new ProjectsService(
        repository as unknown as ProjectsRepository,
        notifications as unknown as ProjectNotifications,
    );

    beforeEach(() => {
        vi.resetAllMocks();
        repository.getById.mockResolvedValue(project);
        repository.getAssignableEmployeeIds.mockResolvedValue([]);
        repository.transaction.mockImplementation(async (cb) =>
            cb(repository as unknown as Parameters<typeof cb>[0]),
        );
    });

    it("delegates create and list operations to the repository with the company", async () => {
        repository.create.mockResolvedValue(project);
        repository.getAll.mockResolvedValue([project]);
        repository.getAssignableEmployeeIds.mockResolvedValue([{ id: ownerId }, { id: teamId }]);

        await expect(service.create(input, companyId)).resolves.toEqual(project);
        await expect(service.getAll(companyId)).resolves.toEqual([project]);

        expect(repository.create).toHaveBeenCalledWith(input, companyId, undefined);
        expect(repository.getAll).toHaveBeenCalledExactlyOnceWith(companyId, undefined);
    });

    it("notifies the new team and owner inside the create transaction", async () => {
        repository.getAssignableEmployeeIds.mockResolvedValue([{ id: ownerId }, { id: teamId }]);
        repository.create.mockImplementation(async (_data, _companyId, afterWrite) => {
            await afterWrite?.(tx, project);
            return project;
        });

        await service.create(input, companyId, actor);

        expect(notifications.afterCreate).toHaveBeenCalledWith(
            project,
            [teamId],
            actor.accountId,
            tx,
        );
    });

    it("returns a project by ID within the company", async () => {
        await expect(service.getById(project.id, companyId)).resolves.toEqual(project);
        expect(repository.getById).toHaveBeenCalledWith(
            project.id,
            companyId,
            undefined,
            undefined,
        );
    });

    it("reads with the viewer so private projects stay hidden", async () => {
        repository.getAll.mockResolvedValue([]);

        await service.getAll(companyId, actor);
        await service.getById(project.id, companyId, actor);

        expect(repository.getAll).toHaveBeenCalledWith(companyId, actor);
        expect(repository.getById).toHaveBeenCalledWith(project.id, companyId, undefined, actor);
    });

    it("updates an existing project", async () => {
        const data = { title: "Updated CRM" };
        repository.update.mockResolvedValue({ ...project, ...data });

        await expect(service.update(project.id, companyId, data)).resolves.toEqual({
            ...project,
            ...data,
        });

        expect(repository.getById).toHaveBeenCalledWith(
            project.id,
            companyId,
            undefined,
            undefined,
        );
        expect(repository.update).toHaveBeenCalledWith(project.id, companyId, data);
    });

    it.each([
        [false, "ON_HOLD"],
        [true, "ACTIVE"],
    ] as const)(
        "turns isActive=%s from the toggle button into status %s without employee lookups",
        async (isActive, status) => {
            repository.update.mockResolvedValue({ ...project, isActive, status });

            await service.update(project.id, companyId, { isActive });

            expect(repository.getAssignableEmployeeIds).not.toHaveBeenCalled();
            expect(repository.update).toHaveBeenCalledWith(project.id, companyId, { status });
        },
    );

    it("passes the state before the update to the notifications", async () => {
        const owned = { ...project, ownerId };
        repository.getById.mockResolvedValue(owned);
        repository.getTeamIds.mockResolvedValue([teamId]);
        repository.getAssignableEmployeeIds.mockResolvedValue([{ id: teamId }]);
        const updated = { ...owned, status: "COMPLETED" as const, isActive: false };
        repository.update.mockImplementation(async (_id, _companyId, _data, afterWrite) => {
            await afterWrite?.(tx, updated);
            return updated;
        });

        await service.update(
            project.id,
            companyId,
            { status: "COMPLETED", teamIds: [teamId] },
            actor,
        );

        expect(notifications.afterUpdate).toHaveBeenCalledWith(
            { ownerId, status: "ACTIVE", teamIds: [teamId] },
            updated,
            [teamId],
            actor.accountId,
            tx,
        );
    });

    it("deletes an existing project when confirmName matches exactly in the same transaction", async () => {
        repository.delete.mockResolvedValue(project);

        await expect(service.delete(project.id, companyId, "CRM")).resolves.toEqual(project);

        expect(repository.transaction).toHaveBeenCalledOnce();
        expect(repository.getById).toHaveBeenCalledWith(
            project.id,
            companyId,
            expect.anything(),
            undefined,
        );
        expect(repository.delete).toHaveBeenCalledWith(project.id, companyId, expect.anything());
    });

    it("deletes an existing project when confirmName has leading or trailing spaces", async () => {
        repository.delete.mockResolvedValue(project);

        await expect(service.delete(project.id, companyId, "  CRM  ")).resolves.toEqual(project);

        expect(repository.transaction).toHaveBeenCalledOnce();
        expect(repository.delete).toHaveBeenCalledWith(project.id, companyId, expect.anything());
    });

    it("rejects deletion with 400 if confirmName is missing or empty without calling delete", async () => {
        await expect(service.delete(project.id, companyId, "")).rejects.toMatchObject({
            status: 400,
            message: PROJECT_MESSAGES.CONFIRM_NAME_REQUIRED,
        });

        await expect(service.delete(project.id, companyId, "   ")).rejects.toMatchObject({
            status: 400,
            message: PROJECT_MESSAGES.CONFIRM_NAME_REQUIRED,
        });

        await expect(
            service.delete(project.id, companyId, null as unknown as string),
        ).rejects.toMatchObject({
            status: 400,
            message: PROJECT_MESSAGES.CONFIRM_NAME_REQUIRED,
        });

        expect(repository.delete).not.toHaveBeenCalled();
    });

    it("rejects deletion with 400 if confirmName does not match, without revealing project name", async () => {
        const errPromise = service.delete(project.id, companyId, "Different Name");
        await expect(errPromise).rejects.toMatchObject({
            status: 400,
            message: PROJECT_MESSAGES.CONFIRM_NAME_MISMATCH,
        });
        await errPromise.catch((err) => {
            expect(err.message).not.toContain(project.title);
            expect(PROJECT_MESSAGES.CONFIRM_NAME_MISMATCH).not.toContain(project.title);
        });

        // Case-sensitive check
        await expect(service.delete(project.id, companyId, "crm")).rejects.toMatchObject({
            status: 400,
            message: PROJECT_MESSAGES.CONFIRM_NAME_MISMATCH,
        });

        expect(repository.delete).not.toHaveBeenCalled();
    });

    it("returns 404 when project does not exist during delete", async () => {
        repository.getById.mockResolvedValue(null);

        await expect(service.delete(project.id, companyId, "CRM")).rejects.toMatchObject({
            status: 404,
            message: PROJECT_MESSAGES.NOT_FOUND,
        });

        expect(repository.delete).not.toHaveBeenCalled();
    });

    it.each(["getById", "update"] as const)(
        "returns 404 when a project is missing in the company during %s",
        async (operation) => {
            repository.getById.mockResolvedValue(null);

            const result =
                operation === "update"
                    ? service.update(project.id, companyId, { title: "Updated CRM" })
                    : service[operation](project.id, companyId);

            await expect(result).rejects.toMatchObject({
                status: 404,
                message: PROJECT_MESSAGES.NOT_FOUND,
            });
            expect(repository.update).not.toHaveBeenCalled();
            expect(repository.delete).not.toHaveBeenCalled();
        },
    );
});
