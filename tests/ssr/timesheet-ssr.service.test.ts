import { beforeEach, describe, expect, it, vi } from "vitest";

import { timesheetPageService } from "../../src/modules/timesheet-ssr/timesheet-ssr.service.js";

const mocks = vi.hoisted(() => ({
    employees: vi.fn(),
    projects: vi.fn(),
    types: vi.fn(),
    self: vi.fn(),
    days: vi.fn(),
    viewable: vi.fn(),
}));

vi.mock("#modules/employees/employee.service.js", () => ({
    employeeService: { getAll: mocks.employees },
}));
vi.mock("#modules/projects/projects.service.js", () => ({
    projectsService: { getAll: mocks.projects },
}));
vi.mock("#modules/project-time-types/project-time-type.service.js", () => ({
    projectTimeTypeService: { getAll: mocks.types },
}));
vi.mock("#modules/user-accounts/user-account.service.js", () => ({
    userAccountService: { getEmployeeByAccountId: mocks.self },
}));
vi.mock("#modules/work-days/work-day.service.js", () => ({
    workDayService: { listPeriod: mocks.days, listViewableEmployees: mocks.viewable },
}));

const actor = { userId: "account", role: "WORKER" as const, companyId: "company" };

const project = (id: string, isActive: boolean, ownerId: string | null, members: string[]) => ({
    id,
    title: id,
    isActive,
    ownerId,
    memberships: members.map((employee) => ({ employee: { id: employee } })),
});

describe("timesheetPageService", () => {
    beforeEach(() => {
        Object.values(mocks).forEach((mock) => mock.mockReset());
        mocks.days.mockResolvedValue([]);
        mocks.viewable.mockResolvedValue([
            { id: "other", fullName: "Alan", position: null },
            { id: "me", fullName: "Zoe", position: "Developer" },
        ]);
        mocks.self.mockResolvedValue({ id: "me", companyId: "company" });
        mocks.employees.mockResolvedValue([
            { id: "me", fullName: "Alex", position: "Developer", phoneNumber: "+1" },
            { id: "other", fullName: "Taylor", position: null, phoneNumber: null },
        ]);
        mocks.projects.mockResolvedValue([
            project("owned", true, "me", []),
            project("member", true, null, ["me"]),
            project("foreign", true, "other", ["other"]),
            project("archived", false, "me", ["me"]),
        ]);
        mocks.types.mockResolvedValue([
            { id: "t1", name: "Work", timeTypeIsActive: true },
            { id: "t2", name: "Switched off", timeTypeIsActive: false },
        ]);
    });

    it("offers only what the actor may log: themself, own active projects, enabled types", async () => {
        const result = await timesheetPageService.getPageData(actor, {
            month: "2026-02",
            hide: [],
            people: [],
            projects: [],
        });

        expect(result.employees).toEqual([{ id: "me", fullName: "Alex", position: "Developer" }]);
        expect(result.projects.map(({ id }) => id)).toEqual(["owned", "member"]);
        expect(result.projectTypes).toEqual({
            owned: [{ id: "t1", name: "Work" }],
            member: [{ id: "t1", name: "Work" }],
        });
    });

    it("reads the whole requested month", async () => {
        const result = await timesheetPageService.getPageData(actor, {
            month: "2026-02",
            hide: [],
            people: [],
            projects: [],
        });

        expect(mocks.days).toHaveBeenCalledExactlyOnceWith(
            actor,
            new Date("2026-02-01T00:00:00.000Z"),
            new Date("2026-02-28T00:00:00.000Z"),
        );
        expect(result.days).toHaveLength(28);
        expect(result.period).toEqual({
            month: "2026-02",
            defaultDate: "2026-02-01",
            label: "01 Feb 2026 – 28 Feb 2026",
        });
    });

    it("lists oneself first and keeps a row for a chosen person without hours", async () => {
        const result = await timesheetPageService.getPageData(actor, {
            hide: [],
            people: ["me", "outsider"],
            projects: ["archived"],
        });

        expect(result.people.map(({ id, self, selected }) => [id, self, selected])).toEqual([
            ["me", true, true],
            ["other", false, false],
        ]);
        expect(result.selectedPeople).toBe(1);
        // Switched off projects stay in the filter: they may hold hours of past months.
        expect(result.filterProjects.filter(({ selected }) => selected)).toEqual([
            { id: "archived", title: "archived", selected: true },
        ]);
        // An id outside the visible people only narrows the days and never adds a row.
        expect(result.rows.map(({ id }) => id)).toEqual(["me"]);
    });

    it("narrows the project filter to the visible people, except for OWNER and HR", async () => {
        mocks.viewable.mockResolvedValue([
            { id: "me", fullName: "Zoe", position: null },
            { id: "report", fullName: "Alan", position: null },
        ]);
        mocks.projects.mockResolvedValue([
            project("own", true, "me", []),
            project("reports", false, null, ["report"]),
            project("worked", true, "stranger", []),
            project("foreign", true, "stranger", ["stranger"]),
        ]);
        mocks.days.mockResolvedValue([
            {
                employeeId: "report",
                workDate: "2026-02-02",
                status: "DRAFT",
                entries: [{ projectId: "worked", projectTitle: "worked", minutes: 60 }],
            },
        ]);
        const query = { month: "2026-02", hide: [], people: ["me"], projects: [] };
        const titles = async (role: "MANAGER" | "HR") => {
            const result = await timesheetPageService.getPageData({ ...actor, role }, query);
            return result.filterProjects.map(({ id }) => id);
        };

        // Hours count even while another person is chosen.
        await expect(titles("MANAGER")).resolves.toEqual(["own", "reports", "worked"]);
        await expect(titles("HR")).resolves.toEqual(["own", "reports", "worked", "foreign"]);
    });

    it("offers nothing to log when the account has no employee in the company", async () => {
        mocks.self.mockResolvedValue({ id: "me", companyId: "another" });

        const result = await timesheetPageService.getPageData(actor, {
            hide: [],
            people: [],
            projects: [],
        });

        expect(result.employees).toEqual([]);
        expect(result.projects).toEqual([]);
        expect(mocks.types).not.toHaveBeenCalled();
    });
});
