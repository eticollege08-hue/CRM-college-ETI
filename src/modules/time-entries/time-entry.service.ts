import { HttpStatus } from "#constants/http-status.constants.js";
import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { TIME_TYPE_MESSAGES } from "#modules/time-types/time-type.constants.js";
import { ApiError } from "#utils/error.util.js";
import { dateToDb, localDate } from "#utils/leave-accrual.util.js";

import {
    TIME_ENTRY_COMPANY_WIDE_ROLES,
    TIME_ENTRY_MESSAGES,
    TIME_ENTRY_MIN_DURATION_MS,
    TIME_ENTRY_STEP_MS,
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
type Interval = { startedAt: Date; endedAt: Date };

const EDITABLE_STATUSES: readonly TimeEntryStatus[] = ["DRAFT", "REJECTED"];

export function validateInterval({ startedAt, endedAt }: Interval) {
    const duration = endedAt.getTime() - startedAt.getTime();
    if (duration <= 0) {
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_ENTRY_MESSAGES.INVALID_INTERVAL, [
            { field: "endedAt", message: TIME_ENTRY_MESSAGES.INVALID_INTERVAL },
        ]);
    }
    if (duration < TIME_ENTRY_MIN_DURATION_MS) {
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_ENTRY_MESSAGES.TOO_SHORT, [
            { field: "endedAt", message: TIME_ENTRY_MESSAGES.TOO_SHORT },
        ]);
    }
    if (duration % TIME_ENTRY_STEP_MS !== 0) {
        throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_ENTRY_MESSAGES.NOT_IN_STEPS, [
            { field: "endedAt", message: TIME_ENTRY_MESSAGES.NOT_IN_STEPS },
        ]);
    }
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

        return entry;
    }

    async list(actor: Actor, query: TimeEntryListQuery) {
        if (query.from > query.to) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_ENTRY_MESSAGES.INVALID_RANGE, [
                { field: "to", message: TIME_ENTRY_MESSAGES.INVALID_RANGE },
            ]);
        }
        await this.assertCanAccess(actor, query.employeeId);

        const rows = await this.repository.listByStart(
            actor.companyId,
            query.employeeId,
            query.from,
            query.to,
            (query.page - 1) * query.limit,
            query.limit + 1,
        );

        return {
            timeEntries: rows.slice(0, query.limit),
            hasNext: rows.length > query.limit,
            page: query.page,
            limit: query.limit,
        };
    }

    async create(actor: Actor, data: TimeEntryCreateInput) {
        validateInterval(data);
        await this.assertIsOwn(actor, data.employeeId);

        return await this.repository.transaction(async (tx) => {
            if (!(await this.repository.employeeExists(actor.companyId, data.employeeId, tx))) {
                throw new ApiError(HttpStatus.NOT_FOUND, TIME_ENTRY_MESSAGES.EMPLOYEE_NOT_FOUND);
            }
            await this.assertOwnProject(actor.companyId, data.employeeId, data.projectId, tx);
            await this.assertProjectType(actor.companyId, data.projectId, data.typeId, tx);
            await this.assertNoOverlap(actor.companyId, data.employeeId, data, null, tx);
            await this.assertPeriodOpen(actor.companyId, data.startedAt, tx);

            return await this.repository.create(actor.companyId, data, tx);
        });
    }

    async update(actor: Actor, id: string, data: TimeEntryUpdateInput) {
        validateInterval(data);

        return await this.repository.transaction(async (tx) => {
            const entry = await this.getOwnOrThrow(actor, id, tx);
            if (!EDITABLE_STATUSES.includes(entry.status))
                conflict(TIME_ENTRY_MESSAGES.NOT_EDITABLE);
            await this.assertNoOverlap(actor.companyId, entry.employeeId, data, id, tx);
            await this.assertPeriodOpen(actor.companyId, entry.startedAt, tx);
            await this.assertPeriodOpen(actor.companyId, data.startedAt, tx);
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

            if (!(await this.repository.updateInterval(actor.companyId, id, data, tx))) {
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
            await this.assertPeriodOpen(actor.companyId, entry.startedAt, tx);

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
            // Approved hours always belong to a payroll: the one covering startedAt, opened
            // from the company's payroll settings if it does not exist yet.
            await this.payrolls.ensurePayrollAt(actor.companyId, entry.startedAt, tx);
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

        return entry;
    }

    // A closed payroll can no longer take approvals, so entries of its period must not reach
    // PENDING (or be moved into it) and get stuck there. Periods without a payroll are fine.
    private async assertPeriodOpen(companyId: string, at: Date, tx: Prisma.TransactionClient) {
        if (!(await this.payrollEntries.isPeriodOpen(companyId, at, tx))) {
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

    private async assertNoOverlap(
        companyId: string,
        employeeId: string,
        interval: Interval,
        excludeId: string | null,
        tx: Prisma.TransactionClient,
    ) {
        if (await this.repository.findOverlap(companyId, employeeId, interval, excludeId, tx)) {
            conflict(TIME_ENTRY_MESSAGES.OVERLAP);
        }
        // Weekdays under a pending or approved leave request take no work; weekends may.
        const days = [interval.startedAt, new Date(interval.endedAt.getTime() - 1)]
            .map(localDate)
            .filter((day) => day.dayOfWeek < 6)
            .map(dateToDb);
        if (
            days.length > 0 &&
            (await this.repository.hasLeaveOn(companyId, employeeId, days, tx))
        ) {
            conflict(TIME_ENTRY_MESSAGES.ON_LEAVE);
        }
    }
}

export const timeEntryService = new TimeEntryService();
