import { estimateService } from "#modules/estimates/estimate.service.js";
import { projectTimeTypeService } from "#modules/project-time-types/project-time-type.service.js";
import {
    PROJECT_BILLING_LABELS,
    PROJECT_BUDGET_LABELS,
    PROJECT_STATUS_LABELS,
} from "#modules/projects/projects.constants.js";
import {
    PROJECT_BILLING_TYPES,
    PROJECT_CURRENCIES,
    PROJECT_STATUSES,
} from "#modules/projects/projects.schema.js";
import { projectsService } from "#modules/projects/projects.service.js";
import { timeTypeService } from "#modules/time-types/time-type.service.js";
import { dateFromDb, todayLocal } from "#utils/leave-accrual.util.js";

import type { Project } from "@prisma/client";
import type { ProjectViewer } from "#modules/projects/projects.repository.js";

const formatDeadline = (deadline: Date) =>
    new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
    }).format(deadline);

const plural = (count: number) => `${count} day${count === 1 ? "" : "s"}`;

// Days left as words; finished projects have no countdown.
function deadlineHint(project: Project) {
    if (!project.deadline || project.status === "COMPLETED" || project.status === "ARCHIVED") {
        return null;
    }
    const days = todayLocal().until(dateFromDb(project.deadline)).days;
    if (days < 0) return { text: `Overdue by ${plural(Math.abs(days))}`, tone: "late" };
    if (days === 0) return { text: "Due today", tone: "soon" };
    return { text: `${plural(days)} left`, tone: days <= 7 ? "soon" : "ok" };
}

function formatMoney(amount: Project["budget"], currency: Project["currency"]) {
    if (amount === null) return null;
    return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        maximumFractionDigits: 2,
    }).format(Number(amount.toString()));
}

const CURRENCY_SYMBOLS: Record<Project["currency"], string> = { USD: "$", EUR: "€", UAH: "₴" };

// Labels the pages show for the project settings.
function describeProject(project: Project) {
    return {
        statusLabel: PROJECT_STATUS_LABELS[project.status],
        billingLabel: PROJECT_BILLING_LABELS[project.billingType],
        budgetTitle: PROJECT_BUDGET_LABELS[project.billingType],
        budgetLabel: formatMoney(project.budget, project.currency),
        currencySymbol: CURRENCY_SYMBOLS[project.currency],
        deadlineLabel: project.deadline ? formatDeadline(project.deadline) : null,
        deadlineHint: deadlineHint(project),
    };
}

// Choices for the project forms, in display order.
export const PROJECT_FORM_OPTIONS = {
    statuses: PROJECT_STATUSES.map((value) => ({ value, label: PROJECT_STATUS_LABELS[value] })),
    billingTypes: PROJECT_BILLING_TYPES.map((value) => ({
        value,
        label: PROJECT_BILLING_LABELS[value],
        budgetLabel: PROJECT_BUDGET_LABELS[value],
    })),
    currencies: PROJECT_CURRENCIES.map((value) => ({ value, symbol: CURRENCY_SYMBOLS[value] })),
};

export const projectsPageService = {
    async getPageData(companyId: string, viewer?: ProjectViewer) {
        const projects = await projectsService.getAll(companyId, viewer);
        return {
            projects: projects.map((project) => ({ ...project, ...describeProject(project) })),
            projectCounts: {
                all: projects.length,
                active: projects.filter(({ isActive }) => isActive).length,
                disabled: projects.filter(({ isActive }) => !isActive).length,
            },
        };
    },
    async getProject(id: string, companyId: string, viewer?: ProjectViewer) {
        // Checked first: a private project the viewer may not see is a 404, with nothing loaded.
        const project = await projectsService.getById(id, companyId, viewer);
        const [teamMembers, links, owner, employees, rates, timeTypes] = await Promise.all([
            projectsService.getTeamMembers(id, companyId),
            projectsService.getProjectLinks(id, companyId),
            projectsService.getProjectOwner(id, companyId),
            projectsService.getAssignableEmployees(companyId),
            projectTimeTypeService.getAll(companyId, id),
            timeTypeService.getAll(companyId),
        ]);
        // Company defaults are shown next to the project's own copies for comparison only.
        const companyWorkTypes = timeTypes
            .filter((type) => type.type === "WORK")
            .map(({ id: typeId, name, codeName, isActive, defaultMultiplier }) => ({
                id: typeId,
                name,
                codeName,
                isActive,
                defaultMultiplier,
            }));
        return {
            project,
            rates,
            companyWorkTypes,
            teamMembers: teamMembers.map(({ employee }) => employee),
            teamIds: teamMembers.map(({ employee }) => employee.id),
            employees,
            ownerId: owner?.id ?? "",
            budgetValue: project.budget === null ? "" : project.budget.toString(),
            deadlineValue: project.deadline ? project.deadline.toISOString().slice(0, 10) : "",
            linkUrls: links.map(({ url }) => url),
            projectLinks: links,
            projectOwner: owner,
            ...describeProject(project),
            formOptions: PROJECT_FORM_OPTIONS,
        };
    },
    async getCreatePageData(companyId: string) {
        const employees = await projectsService.getAssignableEmployees(companyId);
        return { employees, formOptions: PROJECT_FORM_OPTIONS };
    },
    // isActive of each estimate is its status in this project.
    async getEstimatePageData(projectId: string, companyId: string, viewer?: ProjectViewer) {
        const project = await projectsService.getById(projectId, companyId, viewer);
        const estimates = await estimateService.getProjectList(projectId, companyId);
        return { project: { id: project.id, title: project.title }, estimates };
    },
};
