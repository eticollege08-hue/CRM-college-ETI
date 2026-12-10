import { beforeEach, describe, expect, it, vi } from "vitest";

import { EstimateService } from "../../src/modules/estimates/estimate.service.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { EstimateRepository } from "../../src/modules/estimates/estimate.repository.js";
import type { ProjectsService } from "../../src/modules/projects/projects.service.js";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const mockEstimate = {
    id: "550e8400-e29b-41d4-a716-446655440000",
    name: "Initial Proposal",
    description: "Detailed proposal document.",
    time: 10,
    payment: 1200 as unknown,
    createdBy: "550e8400-e29b-41d4-a716-446655440001",
    companyId,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
};

describe("EstimateService", () => {
    let repository: {
        create: ReturnType<typeof vi.fn>;
        getById: ReturnType<typeof vi.fn>;
        getList: ReturnType<typeof vi.fn>;
        update: ReturnType<typeof vi.fn>;
        softDelete: ReturnType<typeof vi.fn>;
    };
    let service: EstimateService;

    beforeEach(() => {
        repository = {
            create: vi.fn(),
            getById: vi.fn(),
            getList: vi.fn(),
            update: vi.fn(),
            softDelete: vi.fn(),
        };
        service = new EstimateService(repository as unknown as EstimateRepository);
    });

    describe("create", () => {
        it("creates an estimate assigning createdBy and company from the authenticated actor", async () => {
            const input = {
                name: "New Estimate",
                description: "Description",
                currency: "USD" as const,
                isActive: true,
                time: 5,
                payment: 500,
            };
            const actorId = "user-123";
            repository.create.mockResolvedValue({ ...mockEstimate, ...input, createdBy: actorId });

            const result = await service.create(input, actorId, companyId);

            expect(repository.create).toHaveBeenCalledWith({
                ...input,
                createdBy: actorId,
                companyId,
            });
            expect(result.createdBy).toBe(actorId);
        });
    });

    describe("getById", () => {
        it("returns an estimate when found in the company", async () => {
            repository.getById.mockResolvedValue(mockEstimate);

            const result = await service.getById(mockEstimate.id, companyId);

            expect(repository.getById).toHaveBeenCalledWith(mockEstimate.id, companyId);
            expect(result).toEqual(mockEstimate);
        });

        it("throws 404 when estimate not found, deleted or owned by another company", async () => {
            repository.getById.mockResolvedValue(null);

            await expect(service.getById("non-existent", companyId)).rejects.toMatchObject({
                status: 404,
                message: "Estimate not found.",
            });
        });
    });

    describe("getList", () => {
        it("delegates query parameters and company to repository getList", async () => {
            const query = {
                page: 1,
                pageSize: 20,
                sortBy: "createdAt" as const,
                sortOrder: "desc" as const,
            };
            const mockListResult = {
                estimates: [mockEstimate],
                meta: { totalCount: 1, page: 1, pageSize: 20 },
            };
            repository.getList.mockResolvedValue(mockListResult);

            const result = await service.getList(query, companyId);

            expect(repository.getList).toHaveBeenCalledWith(query, companyId);
            expect(result).toEqual(mockListResult);
        });
    });

    describe("update", () => {
        it("updates editable fields when estimate exists", async () => {
            repository.getById.mockResolvedValue(mockEstimate);
            const updateInput = { name: "Updated Name", time: null };
            const updatedEstimate = { ...mockEstimate, ...updateInput };
            repository.update.mockResolvedValue(updatedEstimate);

            const result = await service.update(mockEstimate.id, companyId, updateInput);

            expect(repository.getById).toHaveBeenCalledWith(mockEstimate.id, companyId);
            expect(repository.update).toHaveBeenCalledWith(mockEstimate.id, companyId, updateInput);
            expect(result.name).toBe("Updated Name");
        });

        it("throws 404 when updating non-existent estimate", async () => {
            repository.getById.mockResolvedValue(null);

            await expect(
                service.update("non-existent", companyId, { name: "New Name" }),
            ).rejects.toMatchObject({
                status: 404,
            });
            expect(repository.update).not.toHaveBeenCalled();
        });
    });

    describe("delete", () => {
        it("performs soft delete when estimate exists", async () => {
            repository.getById.mockResolvedValue(mockEstimate);
            repository.softDelete.mockResolvedValue({
                ...mockEstimate,
                deletedAt: new Date(),
            });

            await service.delete(mockEstimate.id, companyId);

            expect(repository.getById).toHaveBeenCalledWith(mockEstimate.id, companyId);
            expect(repository.softDelete).toHaveBeenCalledWith(mockEstimate.id, companyId);
        });

        it("throws 404 when deleting non-existent estimate", async () => {
            repository.getById.mockResolvedValue(null);

            await expect(service.delete("non-existent", companyId)).rejects.toMatchObject({
                status: 404,
            });
            expect(repository.softDelete).not.toHaveBeenCalled();
        });
    });
});

describe("EstimateService project scope", () => {
    const projectId = "550e8400-e29b-41d4-a716-4466554400p1";
    const createInput = {
        name: "Login page",
        description: "Auth form",
        currency: "USD" as const,
        isActive: true,
        time: 5,
        payment: 500,
    };

    function setup() {
        const repository = {
            getById: vi.fn(),
            getProjectList: vi.fn(),
            createForProject: vi.fn(),
            setProjectStatus: vi.fn(),
        };
        const projects = { getById: vi.fn().mockResolvedValue({ id: projectId, companyId }) };
        const service = new EstimateService(
            repository as unknown as EstimateRepository,
            projects as unknown as ProjectsService,
        );
        return { service, repository, projects };
    }

    it("marks estimates enabled only where this project has them switched on", async () => {
        const { service, repository } = setup();
        repository.getProjectList.mockResolvedValue([
            { ...mockEstimate, id: "enabled", isActive: false, projects: [{ projectId }] },
            { ...mockEstimate, id: "from-other-project", isActive: true, projects: [] },
        ]);

        const result = await service.getProjectList(projectId, companyId);

        expect(repository.getProjectList).toHaveBeenCalledWith(projectId, companyId);
        expect(result.map(({ id, isActive }) => ({ id, isActive }))).toEqual([
            { id: "enabled", isActive: true },
            { id: "from-other-project", isActive: false },
        ]);
        expect(result[0]).not.toHaveProperty("projects");
    });

    it("creates the estimate for the project with the actor and company", async () => {
        const { service, repository } = setup();
        repository.createForProject.mockResolvedValue({ ...mockEstimate, ...createInput });

        const result = await service.createForProject(projectId, createInput, "user-1", companyId);

        expect(repository.createForProject).toHaveBeenCalledWith(
            { ...createInput, createdBy: "user-1", companyId },
            projectId,
        );
        expect(result.isActive).toBe(true);
    });

    it("returns isActive=false when the estimate is created disabled in the project", async () => {
        const { service, repository } = setup();
        repository.createForProject.mockResolvedValue({ ...mockEstimate, isActive: true });

        const result = await service.createForProject(
            projectId,
            { ...createInput, isActive: false },
            "user-1",
            companyId,
        );

        expect(result.isActive).toBe(false);
    });

    it.each([true, false])("sets the project status to %s", async (isActive) => {
        const { service, repository } = setup();
        repository.getById.mockResolvedValue(mockEstimate);

        const result = await service.setProjectStatus(
            projectId,
            mockEstimate.id,
            companyId,
            isActive,
        );

        expect(repository.setProjectStatus).toHaveBeenCalledWith(
            projectId,
            mockEstimate.id,
            companyId,
            isActive,
        );
        expect(result.isActive).toBe(isActive);
    });

    it("throws 404 for a project of another company and writes nothing", async () => {
        const { service, repository, projects } = setup();
        projects.getById.mockRejectedValue(new ApiError(404, "Project not found"));

        await expect(service.getProjectList(projectId, companyId)).rejects.toMatchObject({
            status: 404,
        });
        await expect(
            service.createForProject(projectId, createInput, "user-1", companyId),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
            service.setProjectStatus(projectId, mockEstimate.id, companyId, true),
        ).rejects.toMatchObject({ status: 404 });
        expect(repository.createForProject).not.toHaveBeenCalled();
        expect(repository.setProjectStatus).not.toHaveBeenCalled();
    });

    it("throws 404 when the estimate is missing and leaves the project unchanged", async () => {
        const { service, repository } = setup();
        repository.getById.mockResolvedValue(null);

        await expect(
            service.setProjectStatus(projectId, "missing", companyId, true),
        ).rejects.toMatchObject({ status: 404, message: "Estimate not found." });
        expect(repository.setProjectStatus).not.toHaveBeenCalled();
    });
});
