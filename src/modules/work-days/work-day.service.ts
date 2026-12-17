import { Temporal } from "@js-temporal/polyfill";

import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { TIME_TYPE_MESSAGES } from "#modules/time-types/time-type.constants.js";
import { formatDuration } from "#utils/duration.util.js";
import { ApiError } from "#utils/error.util.js";
import { dateFromDb, todayLocal } from "#utils/leave-accrual.util.js";

import {
    WORK_DAY_COMPANY_WIDE_ROLES,
    WORK_DAY_MESSAGES,
    WORK_DAY_MINUTES_PER_DAY,
} from "./work-day.constants.js";
import { workDayRepository } from "./work-day.repository.js";

import type { Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { HierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "#modules/payrolls/payroll.service.js";
import type { JWT } from "#types/common.types.js";
import type { WorkDayRecord, WorkDayRepository } from "./work-day.repository.js";
import type {
    TimeEntryUpdateInput,
    TimeLogInput,
    WorkDayListQuery,
    WorkDayRejectInput,
} from "./work-day.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type Tx = Prisma.TransactionClient;

const SATURDAY = 6;

// Dates go out as plain calendar days; entries carry their project and type names.
function serialize(day: WorkDayRecord) {
    const totalMinutes = day.entries.reduce((sum, entry) => sum + entry.minutes, 0);

    return {
        ...day,
        workDate: dateFromDb(day.workDate).toString(),
        totalMinutes,
        totalTime: formatDuration(totalMinutes),
        entries: day.entries.map(({ project, type, ...entry }) => ({
            ...entry,
            time: formatDuration(entry.minutes),
            projectTitle: project.title,
            typeName: type.timeType.name,
            typeCodeName: type.timeType.codeName,
        })),
    };
}

function notFound(message: string = WORK_DAY_MESSAGES.NOT_FOUND): never {
    throw new ApiError(HttpStatus.NOT_FOUND, message);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

function unprocessable(field: string, message: string): never {
    throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, message, [{ field, message }]);
}

// A merged entry keeps every comment, one per line.
function appendComment(current: string | null, added: string | undefined) {
    if (!added) return current;

    return current ? `${current}\n${added}` : added;
}

export class WorkDayService {
    constructor(
        private readonly repository: WorkDayRepository = workDayRepository,
        private readonly hierarchy: HierarchyService = hierarchyService,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
        private readonly payrolls: PayrollService = payrollService,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
    ) {}

    async getById(actor: Actor, id: string) {
        const day = await this.repository.getDayById(actor.companyId, id);
        if (!day) notFound();
        await this.assertCanView(actor, day.employeeId);

        return serialize(day);
    }

    async list(actor: Actor, query: WorkDayListQuery) {
        if (query.from && query.to && query.from > query.to) {
            unprocessable("to", WORK_DAY_MESSAGES.INVALID_RANGE);
        }
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();
        if (query.employeeId) await this.assertCanView(actor, query.employeeId);

        const rows = await this.repository.list(
            {
                companyId: actor.companyId,
                employee: salaryScopeWhere(scope),
                ...(query.employeeId ? { employeeId: query.employeeId } : {}),
                ...(query.status ? { status: query.status } : {}),
                ...(query.from || query.to ? { workDate: { gte: query.from, lte: query.to } } : {}),
            },
            (query.page - 1) * query.limit,
            query.limit + 1,
        );

        return {
            workDays: rows.slice(0, query.limit).map(serialize),
            hasNext: rows.length > query.limit,
            page: query.page,
            limit: query.limit,
        };
    }

    // The current employees whose days the actor may see, themself included.
    async listViewableEmployees(actor: Actor) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        return await this.repository.listEmployees({
            ...salaryScopeWhere(scope),
            companyId: actor.companyId,
            deletedAt: null,
        });
    }

    // Every visible day of [from, to] without pagination, for pages that draw a whole month.
    async listPeriod(actor: Actor, from: Date, to: Date) {
        const scope = await this.personalData.getSalaryViewScope(actor);
        if (!scope) notFound();

        const rows = await this.repository.listPeriod({
            companyId: actor.companyId,
            employee: salaryScopeWhere(scope),
            workDate: { gte: from, lte: to },
        });

        return rows.map(({ employee, reviewer, ...day }) => ({
            ...serialize(day),
            employeeName: employee.fullName,
            employeePosition: employee.position,
            reviewerName: reviewer?.fullName ?? null,
        }));
    }

    // Logging the same project and type again adds the time to that entry.
    async logTime(actor: Actor, input: TimeLogInput) {
        const employeeId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            await this.assertOwnProject(actor.companyId, employeeId, input.projectId, tx);
            await this.assertProjectType(actor.companyId, input.projectId, input.typeId, tx);
            await this.assertNotOnLeave(actor.companyId, employeeId, input.workDate, tx);
            await this.payrolls.assertMonthOpen(actor.companyId, input.workDate, tx);

            const day =
                (await this.repository.findDay(actor.companyId, employeeId, input.workDate, tx)) ??
                (await this.repository.createDay(actor.companyId, employeeId, input.workDate, tx));
            await this.lockEditableOrThrow(actor.companyId, day.id, tx);

            const logged = await this.repository.getDayMinutes(day.id, null, tx);
            if (logged + input.time > WORK_DAY_MINUTES_PER_DAY) {
                conflict(WORK_DAY_MESSAGES.DAY_LIMIT);
            }

            const existing = await this.repository.findEntry(
                day.id,
                input.projectId,
                input.typeId,
                tx,
            );
            if (existing) {
                await this.repository.updateEntry(
                    existing.id,
                    {
                        minutes: existing.minutes + input.time,
                        comment: appendComment(existing.comment, input.comment),
                    },
                    tx,
                );
            } else {
                await this.repository.createEntry(
                    actor.companyId,
                    {
                        workDayId: day.id,
                        employeeId,
                        projectId: input.projectId,
                        typeId: input.typeId,
                        minutes: input.time,
                        comment: input.comment ?? null,
                    },
                    tx,
                );
            }

            return await this.getUpdatedOrThrow(actor.companyId, day.id, tx);
        });
    }

    async updateEntry(actor: Actor, entryId: string, input: TimeEntryUpdateInput) {
        return await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnEntryOrThrow(actor, entryId, tx);
            await this.payrolls.assertMonthOpen(actor.companyId, entry.workDay.workDate, tx);
            await this.lockEditableOrThrow(actor.companyId, entry.workDayId, tx);

            // Types belong to projects, so a project change needs a type of the new project.
            const projectId = input.projectId ?? entry.projectId;
            if (projectId !== entry.projectId) {
                if (!input.typeId) {
                    unprocessable("typeId", WORK_DAY_MESSAGES.TYPE_REQUIRED_FOR_PROJECT);
                }
                await this.assertOwnProject(actor.companyId, entry.employeeId, projectId, tx);
            }
            const typeId = input.typeId ?? entry.typeId;
            if (input.typeId) {
                await this.assertProjectType(actor.companyId, projectId, typeId, tx);
            }
            if (projectId !== entry.projectId || typeId !== entry.typeId) {
                const other = await this.repository.findEntry(
                    entry.workDayId,
                    projectId,
                    typeId,
                    tx,
                );
                if (other) conflict(WORK_DAY_MESSAGES.DUPLICATE);
            }
            if (input.time !== undefined) {
                const others = await this.repository.getDayMinutes(entry.workDayId, entry.id, tx);
                if (others + input.time > WORK_DAY_MINUTES_PER_DAY) {
                    conflict(WORK_DAY_MESSAGES.DAY_LIMIT);
                }
            }

            await this.repository.updateEntry(
                entry.id,
                {
                    minutes: input.time,
                    comment: input.comment,
                    projectId: input.projectId,
                    typeId: input.typeId,
                },
                tx,
            );

            return await this.getUpdatedOrThrow(actor.companyId, entry.workDayId, tx);
        });
    }

    async deleteEntry(actor: Actor, entryId: string) {
        return await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnEntryOrThrow(actor, entryId, tx);
            await this.payrolls.assertMonthOpen(actor.companyId, entry.workDay.workDate, tx);
            await this.lockEditableOrThrow(actor.companyId, entry.workDayId, tx);
            await this.repository.deleteEntry(entry.id, tx);

            return await this.getUpdatedOrThrow(actor.companyId, entry.workDayId, tx);
        });
    }

    // The employee deletes their own draft or rejected day; OWNER, HR and the direct manager may
    // delete a rejected one.
    async deleteDay(actor: Actor, id: string) {
        const actorEmployeeId = await this.getActorEmployeeIdOrThrow(actor);

        await this.repository.transaction(async (tx) => {
            const day = await this.repository.getDayById(actor.companyId, id, tx);
            if (!day) notFound();

            const isOwn = day.employeeId === actorEmployeeId;
            if (!isOwn) await this.assertCanReviewAsManager(actor, actorEmployeeId, day.employeeId);

            const statuses = isOwn ? (["DRAFT", "REJECTED"] as const) : (["REJECTED"] as const);
            if (!(await this.repository.deleteDay(actor.companyId, id, [...statuses], tx))) {
                conflict(WORK_DAY_MESSAGES.NOT_DELETABLE);
            }
        });
    }

    async submit(actor: Actor, id: string) {
        const employeeId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            const day = await this.repository.getDayById(actor.companyId, id, tx);
            if (!day || day.employeeId !== employeeId) notFound();
            if (Temporal.PlainDate.compare(dateFromDb(day.workDate), todayLocal()) > 0) {
                unprocessable("workDate", WORK_DAY_MESSAGES.FUTURE_SUBMIT);
            }
            if (day.entries.length === 0) conflict(WORK_DAY_MESSAGES.NOT_SUBMITTABLE);
            await this.payrolls.assertMonthOpen(actor.companyId, day.workDate, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "DRAFT",
                { status: "PENDING", submittedAt: new Date() },
                tx,
            );
            if (!changed) conflict(WORK_DAY_MESSAGES.NOT_SUBMITTABLE);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async approve(actor: Actor, id: string) {
        const reviewerId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            const day = await this.getReviewableOrThrow(actor, reviewerId, id, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "PENDING",
                { status: "APPROVED", reviewedById: reviewerId, reviewedAt: new Date() },
                tx,
            );
            if (!changed) conflict(WORK_DAY_MESSAGES.NOT_REVIEWABLE);
            // Approved time always belongs to the payroll of its month, opened here if needed; a
            // closed month refuses it.
            const payroll = await this.payrolls.openMonth(actor.companyId, day.workDate, tx);
            await this.payrollEntries.addApprovedDay(actor.companyId, payroll.id, id, tx);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async reject(actor: Actor, id: string, { rejectionReason }: WorkDayRejectInput) {
        const reviewerId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            await this.getReviewableOrThrow(actor, reviewerId, id, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "PENDING",
                {
                    status: "REJECTED",
                    reviewedById: reviewerId,
                    reviewedAt: new Date(),
                    rejectionReason,
                },
                tx,
            );
            if (!changed) conflict(WORK_DAY_MESSAGES.NOT_REVIEWABLE);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    /* HELPERS */

    // Reading follows the salary rule: OWNER/HR the whole company, a MANAGER also direct
    // subordinates, everyone their own.
    private async assertCanView(actor: Actor, employeeId: string) {
        const allowed = await this.personalData.mayAccess(
            actor,
            { id: employeeId, companyId: actor.companyId },
            "salary",
            "view",
        );
        if (!allowed) notFound();
    }

    // OWNER/HR act on anyone in the company, a MANAGER on direct subordinates; others see nothing.
    private async assertCanReviewAsManager(
        actor: Actor,
        actorEmployeeId: string,
        employeeId: string,
    ) {
        if (WORK_DAY_COMPANY_WIDE_ROLES.includes(actor.role)) return;
        if (
            actor.role === "MANAGER" &&
            (await this.hierarchy.isManager(employeeId, actorEmployeeId, actor.companyId))
        ) {
            return;
        }
        notFound();
    }

    private async getActorEmployeeIdOrThrow(actor: Actor) {
        const employeeId = await this.repository.getActorEmployeeId(actor.companyId, actor.userId);
        if (!employeeId) notFound();

        return employeeId;
    }

    // Only the employee logs, edits and deletes their own time.
    private async getOwnEntryOrThrow(actor: Actor, id: string, tx: Tx) {
        const entry = await this.repository.getEntryById(actor.companyId, id, tx);
        const employeeId = await this.getActorEmployeeIdOrThrow(actor);
        if (!entry || entry.employeeId !== employeeId) notFound(WORK_DAY_MESSAGES.ENTRY_NOT_FOUND);

        return entry;
    }

    private async lockEditableOrThrow(companyId: string, dayId: string, tx: Tx) {
        if (!(await this.repository.lockEditable(companyId, dayId, tx))) {
            conflict(WORK_DAY_MESSAGES.NOT_EDITABLE);
        }
    }

    // A manager's days are reviewed by the manager themself or by their direct manager; anyone
    // else's by OWNER, HR or their direct manager, never by themselves.
    private async getReviewableOrThrow(actor: Actor, reviewerId: string, id: string, tx: Tx) {
        const day = await this.repository.getDayById(actor.companyId, id, tx);
        if (!day) notFound();

        const ownerRole = await this.repository.getEmployeeRole(
            actor.companyId,
            day.employeeId,
            tx,
        );
        if (ownerRole === "MANAGER") {
            const isSelf = day.employeeId === reviewerId;
            const isOwnersManager =
                !isSelf &&
                (await this.hierarchy.isManager(day.employeeId, reviewerId, actor.companyId));
            if (!isSelf && !isOwnersManager) notFound();
            return day;
        }

        if (day.employeeId === reviewerId) conflict(WORK_DAY_MESSAGES.SELF_REVIEW);
        await this.assertCanReviewAsManager(actor, reviewerId, day.employeeId);

        return day;
    }

    private async getUpdatedOrThrow(companyId: string, id: string, tx: Tx) {
        const day = await this.repository.getDayById(companyId, id, tx);
        if (!day) notFound();

        return serialize(day);
    }

    private async assertProjectType(companyId: string, projectId: string, typeId: string, tx: Tx) {
        if (!(await this.repository.activeTypeExists(companyId, projectId, typeId, tx))) {
            notFound(TIME_TYPE_MESSAGES.NOT_FOUND);
        }
    }

    // Someone else's project looks the same as a missing one.
    private async assertOwnProject(
        companyId: string,
        employeeId: string,
        projectId: string,
        tx: Tx,
    ) {
        if (
            !(await this.repository.activeProjectOfEmployeeExists(
                companyId,
                employeeId,
                projectId,
                tx,
            ))
        ) {
            notFound(WORK_DAY_MESSAGES.PROJECT_NOT_FOUND);
        }
    }

    // No work on weekdays under a pending or approved leave request; weekends may take work.
    private async assertNotOnLeave(companyId: string, employeeId: string, workDate: Date, tx: Tx) {
        if (
            dateFromDb(workDate).dayOfWeek < SATURDAY &&
            (await this.repository.hasLeaveOn(companyId, employeeId, workDate, tx))
        ) {
            conflict(WORK_DAY_MESSAGES.ON_LEAVE);
        }
    }
}

export const workDayService = new WorkDayService();
