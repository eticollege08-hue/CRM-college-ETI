import { beforeEach, describe, expect, it, vi } from "vitest";

import { timesheetPageService } from "../../src/modules/timesheet-ssr/timesheet-ssr.service.js";

const { getEmployees, getProjects } = vi.hoisted(() => ({
    getEmployees: vi.fn(),
    getProjects: vi.fn(),
}));

vi.mock("#modules/employees/employee.service.js", () => ({
    employeeService: { getAll: getEmployees },
}));
vi.mock("#modules/projects/projects.service.js", () => ({
    projectsService: { getAll: getProjects },
}));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";

describe("timesheetPageService", () => {
    beforeEach(() => {
        getEmployees.mockReset();
        getProjects.mockReset();
    });

    it("returns sorted public employee fields and only active projects of the company", async () => {
        getEmployees.mockResolvedValue([
            { id: "e2", fullName: "Taylor Smith", position: "Developer", phoneNumber: "+1" },
            { id: "e1", fullName: "Alex Johnson", position: "Manager", phoneNumber: "+2" },
            { id: "e3", fullName: null, position: null, phoneNumber: null },
        ]);
        getProjects.mockResolvedValue([
            { id: "p1", title: "CRM Platform", isActive: true, budget: 1 },
            { id: "p2", title: "Archived", isActive: false, budget: 2 },
        ]);

        const result = await timesheetPageService.getPageData(companyId);

        expect(getEmployees).toHaveBeenCalledExactlyOnceWith(companyId);
        expect(getProjects).toHaveBeenCalledExactlyOnceWith(companyId);
        expect(result).toEqual({
            employees: [
                { id: "e3", fullName: null, position: null },
                { id: "e1", fullName: "Alex Johnson", position: "Manager" },
                { id: "e2", fullName: "Taylor Smith", position: "Developer" },
            ],
            projects: [{ id: "p1", title: "CRM Platform" }],
        });
    });

    it("returns empty lists when the company has no employees or projects", async () => {
        getEmployees.mockResolvedValue([]);
        getProjects.mockResolvedValue([]);

        await expect(timesheetPageService.getPageData(companyId)).resolves.toEqual({
            employees: [],
            projects: [],
        });
    });
});
