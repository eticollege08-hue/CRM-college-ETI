import { Temporal } from "@js-temporal/polyfill";

import { employeeService } from "#modules/employees/employee.service.js";
import { projectTimeTypeService } from "#modules/project-time-types/project-time-type.service.js";
import { projectsService } from "#modules/projects/projects.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { WORK_DAY_COMPANY_WIDE_ROLES } from "#modules/work-days/work-day.constants.js";
import { workDayService } from "#modules/work-days/work-day.service.js";
import { dateToDb, todayLocal } from "#utils/leave-accrual.util.js";

import { buildTimesheetGrid } from "./timesheet-ssr.grid.js";

import type { JWT } from "#types/common.types.js";
import type { TimesheetQuery } from "./timesheet-ssr.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;

export const timesheetPageService = {
    async getPageData(actor: Actor, query: TimesheetQuery) {
        const today = todayLocal();
        const first = query.month
            ? Temporal.PlainDate.from(`${query.month}-01`)
            : today.with({ day: 1 });
        const last = first.add({ months: 1 }).subtract({ days: 1 });
        const month = first.toString().slice(0, 7);

        const [days, viewable, account, projects] = await Promise.all([
            workDayService.listPeriod(actor, dateToDb(first), dateToDb(last)),
            workDayService.listViewableEmployees(actor),
            userAccountService.getEmployeeByAccountId(actor.userId),
            // Private projects included: the hours of people the viewer may see are shown anyway.
            projectsService.getAll(actor.companyId),
        ]);
        const self = account && account.companyId === actor.companyId ? account : null;

        // Time can only be logged by oneself, on an active project one owns or is a member of.
        const ownProjects = self
            ? projects.filter(
                  (project) =>
                      project.isActive &&
                      (project.ownerId === self.id ||
                          project.memberships.some(({ employee }) => employee.id === self.id)),
              )
            : [];
        const loggable = await Promise.all(
            ownProjects.map(async ({ id, title }) => {
                const types = await projectTimeTypeService.getAll(actor.companyId, id);
                return {
                    id,
                    title,
                    types: types
                        .filter((type) => type.timeTypeIsActive)
                        .map((type) => ({ id: type.id, name: type.name })),
                };
            }),
        );

        // The company id overload skips personal data serialization: the form needs no salary.
        const employees = self
            ? (await employeeService.getAll(actor.companyId))
                  .filter(({ id }) => id === self.id)
                  .map(({ id, fullName, position }) => ({ id, fullName, position }))
            : [];

        const chosen = new Set(query.people);
        // Oneself first: picking only one's own hours is the usual reason to filter.
        const people = viewable
            .map(({ id, fullName, position }) => ({
                id,
                name: fullName ?? "Unnamed employee",
                position,
                self: id === self?.id,
                selected: chosen.has(id),
            }))
            .sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name));

        const chosenProjects = new Set(query.projects);
        // OWNER and HR filter by any project. Others get those their visible people own, belong
        // to or logged hours on this month; a chosen one stays listed so it can be unticked.
        const visibleIds = new Set(viewable.map(({ id }) => id));
        const workedOn = new Set(
            days.flatMap((day) => day.entries.map(({ projectId }) => projectId)),
        );
        const seesAll = WORK_DAY_COMPANY_WIDE_ROLES.includes(actor.role);
        // Switched off projects are not skipped: they may hold hours of past months.
        const filterProjects = projects
            .filter(
                (project) =>
                    seesAll ||
                    chosenProjects.has(project.id) ||
                    workedOn.has(project.id) ||
                    (project.ownerId !== null && visibleIds.has(project.ownerId)) ||
                    project.memberships.some(({ employee }) => visibleIds.has(employee.id)),
            )
            .map(({ id, title }) => ({ id, title, selected: chosenProjects.has(id) }));

        const chosenDays = chosen.size ? days.filter((day) => chosen.has(day.employeeId)) : days;

        const defaultDate =
            today.toString().slice(0, 7) === month ? today.toString() : first.toString();

        return {
            employees,
            projects: loggable.map(({ id, title }) => ({ id, title })),
            statusFilters: { hidden: query.hide },
            people,
            selectedPeople: people.filter(({ selected }) => selected).length,
            filterProjects,
            selectedProjects: filterProjects.filter(({ selected }) => selected).length,
            ...buildTimesheetGrid({
                days: chosenDays,
                first,
                today,
                hidden: query.hide,
                onlyProjects: query.projects,
                // A chosen person keeps a row even without hours.
                chosen: people.filter(({ selected }) => selected),
            }),
            period: { month, defaultDate, ...formatPeriod(first, last) },
            projectTypes: Object.fromEntries(loggable.map(({ id, types }) => [id, types])),
        };
    },
};

function formatPeriod(first: Temporal.PlainDate, last: Temporal.PlainDate) {
    const format = new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
    });
    return { label: `${format.format(dateToDb(first))} – ${format.format(dateToDb(last))}` };
}
