import { afterEach, describe, expect, it, vi } from "vitest";

import {
    ProjectsRepository,
    projectVisibility,
} from "../../src/modules/projects/projects.repository.js";

import type { Prisma, PrismaClient } from "@prisma/client";
import type { ProjectTimeTypeRepository } from "../../src/modules/project-time-types/project-time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const companyId = "company-1";
const accountId = "account-1";

function makeRepository() {
    const project = { create: vi.fn(), update: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() };
    const tx = {
        project,
        projectLink: { createMany: vi.fn(), deleteMany: vi.fn() },
        employeeProject: { createMany: vi.fn(), deleteMany: vi.fn() },
    };
    const db = {
        ...tx,
        $transaction: vi.fn(async (operation: (client: typeof tx) => unknown) => operation(tx)),
    };
    const timeTypes = { copyCompanyDefaults: vi.fn() };
    const repository = new ProjectsRepository(
        db as unknown as PrismaClient,
        timeTypes as unknown as ProjectTimeTypeRepository,
    );
    return { project, repository, tx: tx as unknown as Prisma.TransactionClient };
}

describe("projectVisibility", () => {
    it.each(["OWNER", "HR"] as const)("lets %s see every project", (role) => {
        expect(projectVisibility({ role, accountId })).toEqual({});
    });

    it("shows nothing extra to internal callers without a viewer", () => {
        expect(projectVisibility()).toEqual({});
    });

    it.each(["MANAGER", "RECRUITER", "WORKER"] as const)(
        "limits %s to public projects and those they own or work on",
        (role) => {
            const self = { userAccount: { id: accountId } };
            expect(projectVisibility({ role, accountId })).toEqual({
                OR: [
                    { isPrivate: false },
                    { owner: self },
                    { memberships: { some: { employee: self } } },
                ],
            });
        },
    );
});

describe("ProjectsRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("filters reads by the viewer", async () => {
        const { project, repository } = makeRepository();
        project.findFirst.mockResolvedValue(null);

        await repository.getById("p1", companyId, undefined, { role: "WORKER", accountId });

        expect(project.findFirst).toHaveBeenCalledWith({
            where: {
                id: "p1",
                companyId,
                ...projectVisibility({ role: "WORKER", accountId }),
            },
        });
    });

    it.each([
        ["ACTIVE", true],
        ["PLANNED", false],
        ["ON_HOLD", false],
    ] as const)("keeps isActive in step with status %s on create", async (status, isActive) => {
        const { project, repository, tx } = makeRepository();
        const created = { id: "p1", companyId };
        project.create.mockResolvedValue(created);
        const afterWrite = vi.fn();

        await repository.create(
            {
                title: "CRM",
                description: "Internal CRM",
                ownerId: "owner-1",
                links: [],
                teamIds: [],
                currency: "USD",
                billingType: "HOURLY",
                status,
                isPrivate: false,
            },
            companyId,
            afterWrite,
        );

        expect(project.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ status, isActive, companyId }),
        });
        expect(afterWrite).toHaveBeenCalledWith(tx, created);
    });

    it("sets isActive only when the status changes", async () => {
        const { project, repository } = makeRepository();
        project.update.mockResolvedValue({ id: "p1" });

        await repository.update("p1", companyId, { status: "COMPLETED" });
        await repository.update("p1", companyId, { title: "Renamed" });

        expect(project.update).toHaveBeenNthCalledWith(1, {
            where: { id: "p1", companyId },
            data: { status: "COMPLETED", isActive: false },
        });
        expect(project.update).toHaveBeenNthCalledWith(2, {
            where: { id: "p1", companyId },
            data: { title: "Renamed" },
        });
    });
});
