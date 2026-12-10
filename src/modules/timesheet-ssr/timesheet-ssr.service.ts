import { employeeService } from "#modules/employees/employee.service.js";
import { projectsService } from "#modules/projects/projects.service.js";

export const timesheetPageService = {
    async getPageData(companyId: string) {
        // The company id overload skips personal data serialization: the form needs no salary.
        const [employees, projects] = await Promise.all([
            employeeService.getAll(companyId),
            projectsService.getAll(companyId),
        ]);
        return {
            employees: employees
                .map(({ id, fullName, position }) => ({ id, fullName, position }))
                .sort((a, b) => (a.fullName ?? "").localeCompare(b.fullName ?? "")),
            // Time can only be logged against projects that are still active.
            projects: projects
                .filter((project) => project.isActive)
                .map(({ id, title }) => ({ id, title })),
        };
    },
};
