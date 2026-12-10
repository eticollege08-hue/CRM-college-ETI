import { estimateService } from "#modules/estimates/estimate.service.js";
import { projectsService } from "#modules/projects/projects.service.js";

export const projectsPageService = {
    async getPageData(companyId: string) {
        const projects = await projectsService.getAll(companyId);
        return {
            projects: projects.map((project) => ({
                ...project,
                deadlineLabel: project.deadline
                    ? new Intl.DateTimeFormat("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          timeZone: "UTC",
                      }).format(project.deadline)
                    : null,
            })),
            projectCounts: {
                all: projects.length,
                active: projects.filter(({ isActive }) => isActive).length,
                disabled: projects.filter(({ isActive }) => !isActive).length,
            },
        };
    },
    async getProject(id: string, companyId: string) {
        const [project, teamMembers, links, owner, employees] = await Promise.all([
            projectsService.getById(id, companyId),
            projectsService.getTeamMembers(id, companyId),
            projectsService.getProjectLinks(id, companyId),
            projectsService.getProjectOwner(id, companyId),
            projectsService.getAssignableEmployees(companyId),
        ]);
        return {
            project,
            teamMembers: teamMembers.map(({ employee }) => employee),
            teamIds: teamMembers.map(({ employee }) => employee.id),
            employees,
            ownerId: owner?.id ?? "",
            budgetValue: project.budget === null ? "" : project.budget.toString(),
            deadlineValue: project.deadline ? project.deadline.toISOString().slice(0, 10) : "",
            linkUrls: links.map(({ url }) => url),
            projectLinks: links,
            projectOwner: owner,
            deadlineLabel: project.deadline
                ? new Intl.DateTimeFormat("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: "UTC",
                  }).format(project.deadline)
                : null,
            budgetLabel:
                project.budget !== null
                    ? `$${Number(project.budget.toString()).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                    : null,
        };
    },
    async getCreatePageData(companyId: string) {
        const employees = await projectsService.getAssignableEmployees(companyId);
        return { employees };
    },
    // isActive of each estimate is its status in this project.
    async getEstimatePageData(projectId: string, companyId: string) {
        const project = await projectsService.getById(projectId, companyId);
        const estimates = await estimateService.getProjectList(projectId, companyId);
        return { project: { id: project.id, title: project.title }, estimates };
    },
};
