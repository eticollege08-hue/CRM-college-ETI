import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { projectsPageService } from "../../src/modules/projects-ssr/projects-ssr.service.js";

const { getAll, getById, getProjectList, getRates, getTimeTypes, projectExtras } = vi.hoisted(
    () => ({
        getAll: vi.fn(),
        getById: vi.fn(),
        getProjectList: vi.fn(),
        getRates: vi.fn(),
        getTimeTypes: vi.fn(),
        projectExtras: {
            getTeamMembers: vi.fn(),
            getProjectLinks: vi.fn(),
            getProjectOwner: vi.fn(),
            getAssignableEmployees: vi.fn(),
        },
    }),
);

vi.mock("#modules/projects/projects.service.js", () => ({
    projectsService: { getAll, getById, ...projectExtras },
}));
vi.mock("#modules/project-time-types/project-time-type.service.js", () => ({
    projectTimeTypeService: { getAll: getRates },
}));
vi.mock("#modules/time-types/time-type.service.js", () => ({
    timeTypeService: { getAll: getTimeTypes },
}));
vi.mock("#modules/estimates/estimate.service.js", () => ({
    estimateService: { getProjectList },
}));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const projects = [
    {
        id: "550e8400-e29b-41d4-a716-446655440000",
        title: "CRM",
        description: "Internal CRM project",
        companyId,
        isActive: true,
        status: "ACTIVE",
        billingType: "HOURLY",
        currency: "USD",
        budget: null,
        isPrivate: false,
        deadline: new Date("2026-12-31T00:00:00.000Z"),
        employeeProjects: [{ employee: { id: "employee-1", fullName: "Alex Johnson" } }],
    },
];

describe("projectsPageService", () => {
    beforeEach(() => {
        getAll.mockReset();
        getById.mockReset();
        getProjectList.mockReset();
        // Deadline countdowns are relative to today in Europe/Kyiv.
        vi.useFakeTimers({ now: new Date("2026-12-12T10:00:00.000Z"), toFake: ["Date"] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("describes status, billing, budget in its currency and the deadline countdown", async () => {
        const project = {
            ...projects[0],
            status: "ON_HOLD",
            billingType: "MONTHLY",
            currency: "EUR",
            budget: { toString: () => "12500.5" },
            deadline: new Date("2026-12-17T00:00:00.000Z"),
        };
        getById.mockResolvedValue(project);
        projectExtras.getTeamMembers.mockResolvedValue([]);
        projectExtras.getProjectLinks.mockResolvedValue([]);
        projectExtras.getProjectOwner.mockResolvedValue(null);
        projectExtras.getAssignableEmployees.mockResolvedValue([]);
        getRates.mockResolvedValue([]);
        getTimeTypes.mockResolvedValue([]);
        const viewer = { accountId: "account-1", role: "WORKER" as const };

        const data = await projectsPageService.getProject(project.id, companyId, viewer);

        expect(getById).toHaveBeenCalledExactlyOnceWith(project.id, companyId, viewer);
        expect(data).toMatchObject({
            statusLabel: "On hold",
            billingLabel: "Monthly retainer",
            budgetTitle: "Monthly fee",
            budgetLabel: "€12,500.50",
            currencySymbol: "€",
            deadlineLabel: "Dec 17, 2026",
            deadlineHint: { text: "5 days left", tone: "soon" },
        });
    });

    it.each([
        ["2026-12-01", "ACTIVE", { text: "Overdue by 11 days", tone: "late" }],
        ["2026-12-12", "ACTIVE", { text: "Due today", tone: "soon" }],
        ["2027-01-31", "PLANNED", { text: "50 days left", tone: "ok" }],
        ["2026-12-01", "COMPLETED", null],
    ])("counts down to a deadline on %s for a %s project", async (deadline, status, hint) => {
        getAll.mockResolvedValue([
            { ...projects[0], status, deadline: new Date(`${deadline}T00:00:00.000Z`) },
        ]);

        const { projects: rows } = await projectsPageService.getPageData(companyId);

        expect(rows[0].deadlineHint).toEqual(hint);
    });

    it("passes the project's own hour rates and the company WORK defaults to the details page", async () => {
        const project = { ...projects[0], budget: null, deadline: null };
        const rates = [{ id: "rate-1", timeTypeId: "work", multiplier: 1.5 }];
        getById.mockResolvedValue(project);
        projectExtras.getTeamMembers.mockResolvedValue([]);
        projectExtras.getProjectLinks.mockResolvedValue([]);
        projectExtras.getProjectOwner.mockResolvedValue(null);
        projectExtras.getAssignableEmployees.mockResolvedValue([]);
        getRates.mockResolvedValue(rates);
        getTimeTypes.mockResolvedValue([
            {
                id: "work",
                type: "WORK",
                name: "Work",
                codeName: "work",
                isActive: true,
                defaultMultiplier: 1,
                leavePolicy: null,
            },
            { id: "pto", type: "LEAVE", name: "Paid Time Off", codeName: "paid_time_off" },
        ]);

        const data = await projectsPageService.getProject(project.id, companyId);

        expect(getRates).toHaveBeenCalledExactlyOnceWith(companyId, project.id);
        expect(getTimeTypes).toHaveBeenCalledExactlyOnceWith(companyId);
        expect(data.rates).toBe(rates);
        expect(data.companyWorkTypes).toEqual([
            { id: "work", name: "Work", codeName: "work", isActive: true, defaultMultiplier: 1 },
        ]);
    });

    it("returns the company's projects for the SSR page", async () => {
        getAll.mockResolvedValue(projects);

        const result = await projectsPageService.getPageData(companyId);

        expect(getAll).toHaveBeenCalledExactlyOnceWith(companyId, undefined);
        expect(result).toEqual({
            projects: [
                {
                    ...projects[0],
                    statusLabel: "Active",
                    billingLabel: "Hourly",
                    budgetTitle: "Budget",
                    budgetLabel: null,
                    currencySymbol: "$",
                    deadlineLabel: "Dec 31, 2026",
                    deadlineHint: { text: "19 days left", tone: "ok" },
                },
            ],
            projectCounts: { all: 1, active: 1, disabled: 0 },
        });
    });

    it("forwards errors from the projects service", async () => {
        const error = new Error("Project lookup failed");
        getAll.mockRejectedValue(error);

        await expect(projectsPageService.getPageData(companyId)).rejects.toBe(error);
    });

    it("returns the project and its per-project estimate statuses for the estimate page", async () => {
        const estimates = [
            { id: "on", name: "Login", isActive: true },
            { id: "off", name: "Reports", isActive: false },
        ];
        getById.mockResolvedValue(projects[0]);
        getProjectList.mockResolvedValue(estimates);

        const result = await projectsPageService.getEstimatePageData(projects[0].id, companyId);

        expect(getById).toHaveBeenCalledExactlyOnceWith(projects[0].id, companyId, undefined);
        expect(getProjectList).toHaveBeenCalledExactlyOnceWith(projects[0].id, companyId);
        expect(result).toEqual({ project: { id: projects[0].id, title: "CRM" }, estimates });
    });

    it("does not load estimates for a project outside the company", async () => {
        const error = Object.assign(new Error("Project not found"), { status: 404 });
        getById.mockRejectedValue(error);

        await expect(
            projectsPageService.getEstimatePageData(projects[0].id, companyId),
        ).rejects.toBe(error);
        expect(getProjectList).not.toHaveBeenCalled();
    });
});
