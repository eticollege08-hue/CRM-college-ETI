import { HttpStatus } from "#constants/http-status.constants.js";
import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { TIME_TYPE_MESSAGES } from "#modules/time-types/time-type.constants.js";
import { ApiError } from "#utils/error.util.js";
import { dateFromDb } from "#utils/leave-accrual.util.js";
import { workDayStart } from "#utils/work-date.util.js";

import {
    TIME_ENTRY_COMPANY_WIDE_ROLES,
    TIME_ENTRY_MESSAGES,
    TIME_ENTRY_MINUTES_PER_DAY,
} from "./time-entry.constants.js";
import { timeEntryRepository } from "./time-entry.repository.js";

import type { Prisma, TimeEntryStatus } from "@prisma/client";
import type { HierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "#modules/payrolls/payroll.service.js";
import type { JWT } from "#types/common.types.js";
import type { TimeEntryRepository } from "./time-entry.repository.js";
import type {
    TimeEntryCreateInput,
    TimeEntryListQuery,
    TimeEntryRejectInput,
    TimeEntryUpdateInput,
} from "./time-entry.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;
// One day of work of one type in one project.
type DayWork = { workDate: Date; minutes: number; projectId: string; typeId: string };

const EDITABLE_STATUSES: readonly TimeEntryStatus[] = ["DRAFT", "REJECTED"];
const SATURDAY = 6;

// Work dates go out as plain calendar days, like leave request dates.
function serialize<T extends { workDate: Date }>(entry: T) {
    return { ...entry, workDate: dateFromDb(entry.workDate).toString() };
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, TIME_ENTRY_MESSAGES.NOT_FOUND);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

export class TimeEntryService {
    constructor(
        private readonly repository: TimeEntryRepository = timeEntryRepository,
        private readonly hierarchy: HierarchyService = hierarchyService,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
        private readonly payrolls: PayrollService = payrollService,
    ) {}

    async getById(actor: Actor, id: string) {
        const entry = await this.repository.getById(actor.companyId, id);
        if (!entry) notFound();
        await this.assertCanAccess(actor, entry.employeeId);

        return serialize(entry);
    }

    async list(actor: Actor, query: TimeEntryListQuery) {
        if (query.from > query.to) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_ENTRY_MESSAGES.INVALID_RANGE, [
                { field: "to", message: TIME_ENTRY_MESSAGES.INVALID_RANGE },
            ]);
        }
        await this.assertCanAccess(actor, query.employeeId);

        const rows = await this.repository.listByDate(
            actor.companyId,
            query.employeeId,
            query.from,
            query.to,
            (query.page - 1) * query.limit,
            query.limit + 1,
        );

        return {
            timeEntries: rows.slice(0, query.limit).map(serialize),
            hasNext: rows.length > query.limit,
            page: query.page,
            limit: query.limit,
        };
    }

    async create(actor: Actor, data: TimeEntryCreateInput) {
        await this.assertIsOwn(actor, data.employeeId);

        return await this.repository.transaction(async (tx) => {
            if (!(await this.repository.employeeExists(actor.companyId, data.employeeId, tx))) {
                throw new ApiError(HttpStatus.NOT_FOUND, TIME_ENTRY_MESSAGES.EMPLOYEE_NOT_FOUND);
            }
            await this.assertOwnProject(actor.companyId, data.employeeId, data.projectId, tx);
            await this.assertProjectType(actor.companyId, data.projectId, data.typeId, tx);
            await this.assertDayFree(actor.companyId, data.employeeId, data, null, tx);
            await this.assertPeriodOpen(actor.companyId, data.workDate, tx);

            return serialize(await this.repository.create(actor.companyId, data, tx));
        });
    }

    async update(actor: Actor, id: string, data: TimeEntryUpdateInput) {
        return await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnOrThrow(actor, id, tx);
            if (!EDITABLE_STATUSES.includes(entry.status))
                conflict(TIME_ENTRY_MESSAGES.NOT_EDITABLE);
            // Types belong to projects, so a project change needs a type of the new project.
            const projectId = data.projectId ?? entry.projectId;
            if (projectId !== entry.projectId) {
                if (!data.typeId) {
                    throw new ApiError(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        TIME_ENTRY_MESSAGES.TYPE_REQUIRED_FOR_PROJECT,
                        [
                            {
                                field: "typeId",
                                message: TIME_ENTRY_MESSAGES.TYPE_REQUIRED_FOR_PROJECT,
                            },
                        ],
                    );
                }
                await this.assertOwnProject(actor.companyId, entry.employeeId, projectId, tx);
            }
            if (data.typeId) {
                await this.assertProjectType(actor.companyId, projectId, data.typeId, tx);
            }
            const next: DayWork = {
                workDate: data.workDate ?? entry.workDate,
                minutes: data.minutes ?? entry.minutes,
                projectId,
                typeId: data.typeId ?? entry.typeId,
            };
            await this.assertDayFree(actor.companyId, entry.employeeId, next, id, tx);
            await this.assertPeriodOpen(actor.companyId, entry.workDate, tx);
            await this.assertPeriodOpen(actor.companyId, next.workDate, tx);

            if (!(await this.repository.update(actor.companyId, id, data, tx))) {
                conflict(TIME_ENTRY_MESSAGES.NOT_EDITABLE);
            }

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async delete(actor: Actor, id: string) {
        await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnOrThrow(actor, id, tx);
            if (entry.status !== "DRAFT") conflict(TIME_ENTRY_MESSAGES.NOT_DELETABLE);

            if (!(await this.repository.deleteDraft(actor.companyId, id, tx))) {
                conflict(TIME_ENTRY_MESSAGES.NOT_DELETABLE);
            }
        });
    }

    async submit(actor: Actor, id: string) {
        return await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnOrThrow(actor, id, tx);
            await this.assertPeriodOpen(actor.companyId, entry.workDate, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "DRAFT",
                { status: "PENDING", rejectionReason: null, approvedAt: null, approvedById: null },
                tx,
            );
            if (!changed) conflict(TIME_ENTRY_MESSAGES.NOT_SUBMITTABLE);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async approve(actor: Actor, id: string) {
        const reviewerId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            const entry = await this.getReviewableOrThrow(actor, reviewerId, id, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "PENDING",
                {
                    status: "APPROVED",
                    approvedAt: new Date(),
                    approvedById: reviewerId,
                    rejectionReason: null,
                },
                tx,
            );
            if (!changed) conflict(TIME_ENTRY_MESSAGES.NOT_REVIEWABLE);
            // Approved hours always belong to a payroll: the one containing the start of the work
            // day, opened from the company's payroll settings if it does not exist yet.
            await this.payrolls.ensurePayrollAt(actor.companyId, workDayStart(entry.workDate), tx);
            if (!(await this.payrollEntries.addApprovedTime(actor.companyId, entry, tx))) {
                conflict(TIME_ENTRY_MESSAGES.NO_PAYROLL);
            }

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async reject(actor: Actor, id: string, { rejectionReason }: TimeEntryRejectInput) {
        const reviewerId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.repository.transaction(async (tx) => {
            await this.getReviewableOrThrow(actor, reviewerId, id, tx);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "PENDING",
                { status: "REJECTED", rejectionReason, approvedAt: null, approvedById: null },
                tx,
            );
            if (!changed) conflict(TIME_ENTRY_MESSAGES.NOT_REVIEWABLE);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    /* HELPERS */

    // Reading: OWNER/HR see the whole company, a MANAGER also sees direct subordinates,
    // everyone sees their own.
    private async assertCanAccess(actor: Actor, employeeId: string) {
        if (TIME_ENTRY_COMPANY_WIDE_ROLES.includes(actor.role)) return;

        const actorEmployeeId = await this.getActorEmployeeIdOrThrow(actor);
        if (actorEmployeeId === employeeId) return;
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

    // Writing: only the employee logs, edits, deletes and submits their own hours; OWNER, HR and
    // managers review them (approve/reject) but cannot change them.
    private async assertIsOwn(actor: Actor, employeeId: string) {
        if ((await this.getActorEmployeeIdOrThrow(actor)) !== employeeId) notFound();
    }

    private async getOwnOrThrow(actor: Actor, id: string, tx: Prisma.TransactionClient) {
        const entry = await this.repository.getById(actor.companyId, id, tx);
        if (!entry) notFound();
        await this.assertIsOwn(actor, entry.employeeId);

        return entry;
    }

    private async getReviewableOrThrow(
        actor: Actor,
        reviewerId: string,
        id: string,
        tx: Prisma.TransactionClient,
    ) {
        const entry = await this.repository.getById(actor.companyId, id, tx);
        if (!entry) notFound();

        // A manager's hours are reviewed only by the manager themself or by their direct manager.
        const ownerRole = await this.repository.getEmployeeRole(actor.companyId, entry.employeeId);
        if (ownerRole === "MANAGER") {
            const isSelf = entry.employeeId === reviewerId;
            const isOwnersManager =
                !isSelf &&
                (await this.hierarchy.isManager(entry.employeeId, reviewerId, actor.companyId));
            if (!isSelf && !isOwnersManager) notFound();
            return entry;
        }

        if (entry.employeeId === reviewerId) conflict(TIME_ENTRY_MESSAGES.SELF_REVIEW);
        if (
            actor.role === "MANAGER" &&
            !(await this.hierarchy.isManager(entry.employeeId, reviewerId, actor.companyId))
        ) {
            notFound();
        }

        return entry;
    }

    private async getUpdatedOrThrow(companyId: string, id: string, tx: Prisma.TransactionClient) {
        const entry = await this.repository.getById(companyId, id, tx);
        if (!entry) notFound();

        return serialize(entry);
    }

    // A closed payroll can no longer take approvals, so entries of its period must not reach
    // PENDING (or be moved into it) and get stuck there. Periods without a payroll are fine.
    private async assertPeriodOpen(
        companyId: string,
        workDate: Date,
        tx: Prisma.TransactionClient,
    ) {
        if (!(await this.payrollEntries.isPeriodOpen(companyId, workDayStart(workDate), tx))) {
            conflict(TIME_ENTRY_MESSAGES.PAYROLL_CLOSED);
        }
    }

    private async assertProjectType(
        companyId: string,
        projectId: string,
        typeId: string,
        tx: Prisma.TransactionClient,
    ) {
        if (!(await this.repository.activeTypeExists(companyId, projectId, typeId, tx))) {
            throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);
        }
    }

    // Someone else's project looks the same as a missing one.
    private async assertOwnProject(
        companyId: string,
        employeeId: string,
        projectId: string,
        tx: Prisma.TransactionClient,
    ) {
        if (
            !(await this.repository.activeProjectOfEmployeeExists(
                companyId,
                employeeId,
                projectId,
                tx,
            ))
        ) {
            throw new ApiError(HttpStatus.NOT_FOUND, TIME_ENTRY_MESSAGES.PROJECT_NOT_FOUND);
        }
    }

    // One not rejected row per day, project and type; at most 24 h a day; no work on weekdays
    // under a pending or approved leave request (weekends may take work).
    private async assertDayFree(
        companyId: string,
        employeeId: string,
        work: DayWork,
        excludeId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        const { workDate, projectId, typeId } = work;
        const slot = { workDate, projectId, typeId };
        if (await this.repository.hasDuplicate(companyId, employeeId, slot, excludeId, tx)) {
            conflict(TIME_ENTRY_MESSAGES.DUPLICATE);
        }
        const logged = await this.repository.getDayMinutes(
            companyId,
            employeeId,
            workDate,
            excludeId,
            tx,
        );
        if (logged + work.minutes > TIME_ENTRY_MINUTES_PER_DAY) {
            conflict(TIME_ENTRY_MESSAGES.DAY_LIMIT);
        }
        if (
            dateFromDb(workDate).dayOfWeek < SATURDAY &&
            (await this.repository.hasLeaveOn(companyId, employeeId, [workDate], tx))
        ) {
            conflict(TIME_ENTRY_MESSAGES.ON_LEAVE);
        }
    }
}

export const timeEntryService = new TimeEntryService();
