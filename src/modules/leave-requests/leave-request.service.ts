import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";

import { HttpStatus } from "#constants/http-status.constants.js";
import {
    employeePersonalDataService,
    salaryScopeWhere,
} from "#modules/employees/employee-personal-data.service.js";
import { eventService } from "#modules/events/event.service.js";
import { hierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { payrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import { payrollService } from "#modules/payrolls/payroll.service.js";
import { leaveEventType } from "#modules/time-types/time-type.constants.js";
import { ApiError } from "#utils/error.util.js";
import {
    dateFromDb,
    dateToDb,
    startOfLocalDay,
    todayLocal,
    workingDays,
    workingDaysInYear,
} from "#utils/leave-accrual.util.js";
import { payrollMonthOfDate } from "#utils/payroll-month.util.js";
import { WORKING_TIME_ZONE } from "#utils/working-hours.util.js";

import { LEAVE_REQUEST_MAX_SPAN_DAYS, LEAVE_REQUEST_MESSAGES } from "./leave-request.constants.js";
import { ACTIVE_LEAVE_STATUSES, leaveRequestRepository } from "./leave-request.repository.js";

import type { LeaveRequestStatus } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { CalendarUndo, EventService } from "#modules/events/event.service.js";
import type { HierarchyService } from "#modules/hierarchy/hierarchy.service.js";
import type { LeaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import type { PayrollEntryService } from "#modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "#modules/payrolls/payroll.service.js";
import type { JWT } from "#types/common.types.js";
import type { LeaveRequestRepository, LeaveRequestRow } from "./leave-request.repository.js";
import type {
    LeaveRequestCreateInput,
    LeaveRequestListQuery,
    LeaveRequestRejectInput,
} from "./leave-request.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type Tx = Prisma.TransactionClient;
type Period = { startDate: Temporal.PlainDate; endDate: Temporal.PlainDate };
type LeaveType = NonNullable<Awaited<ReturnType<LeaveRequestRepository["getLeaveType"]>>>;

// On approval only requests that already hold their days count against the yearly limit.
const YEARLY_LIMIT_APPROVED_STATUSES: LeaveRequestStatus[] = ["APPROVED", "COMPLETED"];

// Paid leave days go into payroll; unpaid ones never touch it.
function isPaid(type: LeaveType) {
    return type.leavePolicy?.isPaid === true;
}

function notFound(): never {
    throw new ApiError(HttpStatus.NOT_FOUND, LEAVE_REQUEST_MESSAGES.NOT_FOUND);
}

function conflict(message: string): never {
    throw new ApiError(HttpStatus.CONFLICT, message);
}

function unprocessable(message: string, field: string): never {
    throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, message, [{ field, message }]);
}

export function serializeLeaveRequest(row: LeaveRequestRow) {
    const { balance, startDate, endDate, ...rest } = row;

    return {
        ...rest,
        startDate: dateFromDb(startDate).toString(),
        endDate: dateFromDb(endDate).toString(),
        name: balance.timeType.name,
        codeName: balance.timeType.codeName,
    };
}

// Whole-day leave of the signed-in employee: PENDING → APPROVED/REJECTED by the reviewer,
// CANCELLED by the employee, COMPLETED after the last day (see LeaveBalanceService.settle,
// which consumes approved days as they come).
export class LeaveRequestService {
    constructor(
        private readonly repository: LeaveRequestRepository = leaveRequestRepository,
        private readonly leaveBalances: LeaveBalanceService = leaveBalanceService,
        private readonly hierarchy: HierarchyService = hierarchyService,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
        private readonly events: EventService = eventService,
        private readonly payrolls: PayrollService = payrollService,
        private readonly payrollEntries: PayrollEntryService = payrollEntryService,
    ) {}

    async create(actor: Actor, data: LeaveRequestCreateInput) {
        const employeeId = await this.getActorEmployeeIdOrThrow(actor);
        const period = {
            startDate: Temporal.PlainDate.from(data.startDate),
            endDate: Temporal.PlainDate.from(data.endDate),
        };
        const days = this.countDays(period);

        return await this.repository.transaction(async (tx) => {
            const type = await this.repository.getLeaveType(actor.companyId, data.timeTypeId, tx);
            if (!type) {
                throw new ApiError(HttpStatus.NOT_FOUND, LEAVE_REQUEST_MESSAGES.TYPE_NOT_FOUND);
            }
            if (type.type !== "LEAVE") {
                unprocessable(LEAVE_REQUEST_MESSAGES.NOT_LEAVE_TYPE, "timeTypeId");
            }
            if (!type.isActive) conflict(LEAVE_REQUEST_MESSAGES.TYPE_INACTIVE);
            if (isPaid(type)) await this.assertPayrollsOpen(actor.companyId, period, tx);

            // Opens the balance if it is missing and brings it up to date.
            await this.leaveBalances.settle(actor.companyId, { employeeId }, tx);
            await this.assertDaysFree(actor.companyId, employeeId, period, null, tx);
            await this.assertBalance(
                actor.companyId,
                { employeeId, timeTypeId: data.timeTypeId, days },
                null,
                tx,
            );
            // Pending requests hold their days too, so several requests cannot add up past it.
            await this.assertYearlyLimit(
                actor.companyId,
                type,
                { employeeId, timeTypeId: data.timeTypeId },
                period,
                ACTIVE_LEAVE_STATUSES,
                null,
                tx,
            );

            const created = await this.repository.create(
                actor.companyId,
                {
                    employeeId,
                    timeTypeId: data.timeTypeId,
                    startDate: dateToDb(period.startDate),
                    endDate: dateToDb(period.endDate),
                    days,
                    ...(data.comment === undefined ? {} : { comment: data.comment }),
                },
                tx,
            );

            return serializeLeaveRequest(created);
        });
    }

    async getById(actor: Actor, id: string) {
        const row = await this.repository.getById(actor.companyId, id);
        if (!row) notFound();
        await this.assertCanView(actor, row.employeeId);
        const settled = await this.repository.transaction(async (tx) => {
            await this.leaveBalances.settle(actor.companyId, { employeeId: row.employeeId }, tx);
            return await this.repository.getById(actor.companyId, id, tx);
        });
        if (!settled) notFound();

        return serializeLeaveRequest(settled);
    }

    // Without employeeId: every request the caller may see (OWNER/HR the company, a MANAGER also
    // direct subordinates, everyone their own) — the reviewer's inbox with status=PENDING.
    async list(actor: Actor, query: LeaveRequestListQuery) {
        if (query.from && query.to && query.from > query.to) {
            unprocessable(LEAVE_REQUEST_MESSAGES.INVALID_RANGE, "to");
        }

        let scope: Prisma.EmployeeLeaveRequestWhereInput;
        if (query.employeeId) {
            await this.assertCanView(actor, query.employeeId);
            scope = { employeeId: query.employeeId };
            await this.repository.transaction((tx) =>
                this.leaveBalances.settle(actor.companyId, { employeeId: query.employeeId }, tx),
            );
        } else {
            const viewScope = await this.personalData.getSalaryViewScope(actor);
            if (!viewScope) notFound();
            scope = { balance: { employee: salaryScopeWhere(viewScope) } };
        }

        const rows = await this.repository.list(
            actor.companyId,
            {
                ...scope,
                ...(query.status ? { status: query.status } : {}),
                ...(query.to
                    ? { startDate: { lte: dateToDb(Temporal.PlainDate.from(query.to)) } }
                    : {}),
                ...(query.from
                    ? { endDate: { gte: dateToDb(Temporal.PlainDate.from(query.from)) } }
                    : {}),
            },
            { skip: (query.page - 1) * query.limit, take: query.limit + 1 },
        );

        return {
            leaveRequests: rows.slice(0, query.limit).map(serializeLeaveRequest),
            hasNext: rows.length > query.limit,
            page: query.page,
            limit: query.limit,
        };
    }

    async approve(actor: Actor, id: string) {
        const reviewerId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.withCalendar(async (tx, setUndo) => {
            const request = await this.getReviewableOrThrow(actor, reviewerId, id, tx);
            const type = await this.repository.getLeaveType(
                actor.companyId,
                request.timeTypeId,
                tx,
            );
            if (!type?.isActive) conflict(LEAVE_REQUEST_MESSAGES.TYPE_INACTIVE);

            const period = {
                startDate: dateFromDb(request.startDate),
                endDate: dateFromDb(request.endDate),
            };
            await this.leaveBalances.settle(
                actor.companyId,
                { employeeId: request.employeeId },
                tx,
            );
            await this.assertNoWorkTime(actor.companyId, request.employeeId, period, tx);
            await this.assertBalance(actor.companyId, request, request.id, tx);
            // The limit may have been lowered since the request was sent; other pending requests
            // do not block this one, they are checked when they are approved themselves.
            await this.assertYearlyLimit(
                actor.companyId,
                type,
                request,
                period,
                YEARLY_LIMIT_APPROVED_STATUSES,
                request.id,
                tx,
            );

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                "PENDING",
                {
                    status: "APPROVED",
                    reviewedById: reviewerId,
                    reviewedAt: new Date(),
                    rejectionReason: null,
                },
                tx,
            );
            if (!changed) conflict(LEAVE_REQUEST_MESSAGES.NOT_PENDING);
            if (isPaid(type)) await this.addToPayroll(actor.companyId, request, type, period, tx);
            // Days that have already come are consumed at once.
            await this.leaveBalances.settle(
                actor.companyId,
                { employeeId: request.employeeId, timeTypeId: request.timeTypeId },
                tx,
            );
            setUndo(await this.createEvent(actor, request, period, tx));

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    async reject(actor: Actor, id: string, { rejectionReason }: LeaveRequestRejectInput) {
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
            if (!changed) conflict(LEAVE_REQUEST_MESSAGES.NOT_PENDING);

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    // The employee withdraws a pending request, or an approved one before its first day; days
    // already taken are never given back.
    async cancel(actor: Actor, id: string) {
        const employeeId = await this.getActorEmployeeIdOrThrow(actor);

        return await this.withCalendar(async (tx, setUndo) => {
            const request = await this.repository.getById(actor.companyId, id, tx);
            if (!request || request.employeeId !== employeeId) notFound();

            const notStarted =
                Temporal.PlainDate.compare(dateFromDb(request.startDate), todayLocal()) > 0;
            const cancellable =
                request.status === "PENDING" || (request.status === "APPROVED" && notStarted);
            if (!cancellable) conflict(LEAVE_REQUEST_MESSAGES.NOT_CANCELLABLE);

            const changed = await this.repository.transition(
                actor.companyId,
                id,
                request.status,
                { status: "CANCELLED", cancelledAt: new Date() },
                tx,
            );
            if (!changed) conflict(LEAVE_REQUEST_MESSAGES.NOT_CANCELLABLE);
            if (request.status === "APPROVED") {
                await this.payrollEntries.removePaidLeave(actor.companyId, id, tx);
            }
            setUndo(await this.events.deleteLeaveEvent(id, actor.companyId, tx));

            return await this.getUpdatedOrThrow(actor.companyId, id, tx);
        });
    }

    /*
     * Approval and cancellation change the calendar in the same transaction; Google is written
     * last, and if the transaction still fails the recorded undo restores it (best effort).
     */
    private async withCalendar<T>(
        operation: (tx: Tx, setUndo: (undo: CalendarUndo) => void) => Promise<T>,
    ): Promise<T> {
        // Held in an object: TypeScript does not see assignments made inside the callback.
        const recorded: { undo: CalendarUndo } = { undo: null };
        try {
            return await this.repository.transaction((tx) =>
                operation(tx, (value) => {
                    recorded.undo ??= value;
                }),
            );
        } catch (error: unknown) {
            if (recorded.undo) await recorded.undo().catch(() => undefined);
            throw error;
        }
    }

    // Whole days in the working time zone, the same shape the calendar uses for absences:
    // from the first midnight to the one after the last day. The employee's account owns it.
    private async createEvent(actor: Actor, request: LeaveRequestRow, period: Period, tx: Tx) {
        const ownerAccountId =
            (await this.repository.getEmployeeAccountId(actor.companyId, request.employeeId, tx)) ??
            actor.userId;
        const { name, codeName } = request.balance.timeType;

        return await this.events.createLeaveEvent(
            {
                leaveRequestId: request.id,
                companyId: actor.companyId,
                ownerAccountId,
                employeeId: request.employeeId,
                type: leaveEventType(codeName),
                title: name,
                description: request.comment ?? "",
                startsAt: startOfLocalDay(period.startDate),
                endsAt: startOfLocalDay(period.endDate.add({ days: 1 })),
                timeZone: WORKING_TIME_ZONE,
            },
            tx,
        );
    }

    // Paid leave is counted in payroll like approved hours: every Mon–Fri day in the payroll of
    // its month. Months without a payroll yet count their days when they open; a CLOSED or PAID
    // payroll refuses the approval (409).
    private async addToPayroll(
        companyId: string,
        request: LeaveRequestRow,
        type: LeaveType,
        period: Period,
        tx: Tx,
    ) {
        const days = workingDays(period.startDate, period.endDate).map(dateToDb);
        await this.payrollEntries.addPaidLeave(
            companyId,
            {
                leaveRequestId: request.id,
                employeeId: request.employeeId,
                timeTypeId: request.timeTypeId,
                typeName: type.name,
                payMultiplier: type.leavePolicy?.payMultiplier ?? new Prisma.Decimal(0),
                days,
            },
            tx,
        );
    }

    // Like work days: no paid leave may be requested into a closed month.
    private async assertPayrollsOpen(companyId: string, period: Period, tx: Tx) {
        const months = new Set(
            workingDays(period.startDate, period.endDate).map((day) =>
                payrollMonthOfDate(dateToDb(day)).periodStart.getTime(),
            ),
        );
        for (const month of months) {
            await this.payrolls.assertMonthOpen(companyId, new Date(month), tx);
        }
    }

    private countDays(period: Period) {
        if (Temporal.PlainDate.compare(period.startDate, period.endDate) > 0) {
            unprocessable(LEAVE_REQUEST_MESSAGES.INVALID_RANGE, "endDate");
        }
        if (period.startDate.until(period.endDate).days + 1 > LEAVE_REQUEST_MAX_SPAN_DAYS) {
            unprocessable(LEAVE_REQUEST_MESSAGES.TOO_LONG, "endDate");
        }
        const days = workingDays(period.startDate, period.endDate).length;
        if (days === 0) unprocessable(LEAVE_REQUEST_MESSAGES.NO_WORKING_DAYS, "startDate");

        return days;
    }

    private async assertDaysFree(
        companyId: string,
        employeeId: string,
        period: Period,
        exceptId: string | null,
        tx: Tx,
    ) {
        const range = { startDate: dateToDb(period.startDate), endDate: dateToDb(period.endDate) };
        if (await this.repository.hasOverlap(companyId, employeeId, range, exceptId, tx)) {
            conflict(LEAVE_REQUEST_MESSAGES.OVERLAP);
        }
        await this.assertNoWorkTime(companyId, employeeId, period, tx);
    }

    // A leave day (Mon–Fri) cannot also carry logged work; weekend work inside the period is fine.
    private async assertNoWorkTime(companyId: string, employeeId: string, period: Period, tx: Tx) {
        const workDates = await this.repository.getWorkDates(
            companyId,
            employeeId,
            dateToDb(period.startDate),
            dateToDb(period.endDate),
            tx,
        );
        if (workDates.some((workDate) => dateFromDb(workDate).dayOfWeek < 6)) {
            conflict(LEAVE_REQUEST_MESSAGES.WORK_TIME_CONFLICT);
        }
    }

    // Types with a balance cannot promise more days than are left after other approved
    // requests, unless the policy allows going negative.
    private async assertBalance(
        companyId: string,
        request: { employeeId: string; timeTypeId: string; days: number },
        exceptId: string | null,
        tx: Tx,
    ) {
        const type = await this.repository.getLeaveType(companyId, request.timeTypeId, tx);
        const policy = type?.leavePolicy;
        if (!policy?.hasBalance || policy.allowNegativeBalance) return;

        const balance = await this.repository.getBalance(
            companyId,
            request.employeeId,
            request.timeTypeId,
            tx,
        );
        const reserved = await this.repository.getReservedDays(
            companyId,
            request.employeeId,
            request.timeTypeId,
            exceptId,
            tx,
        );
        const available = Number(balance?.balance.toString() ?? 0) - reserved;
        if (available < request.days) conflict(LEAVE_REQUEST_MESSAGES.INSUFFICIENT_BALANCE);
    }

    // A type without a balance may cap the Mon–Fri days taken per calendar year; a request that
    // crosses New Year is checked against each year it touches.
    private async assertYearlyLimit(
        companyId: string,
        type: LeaveType,
        request: { employeeId: string; timeTypeId: string },
        period: Period,
        statuses: LeaveRequestStatus[],
        exceptId: string | null,
        tx: Tx,
    ) {
        const limitValue = type.leavePolicy?.yearlyLimit;
        if (limitValue === null || limitValue === undefined) return;
        const limit = Number(limitValue.toString());

        const firstYear = period.startDate.year;
        const lastYear = period.endDate.year;
        const others = await this.repository.getRequestsInRange(
            companyId,
            { employeeId: request.employeeId, timeTypeId: request.timeTypeId },
            statuses,
            {
                from: dateToDb(Temporal.PlainDate.from({ year: firstYear, month: 1, day: 1 })),
                to: dateToDb(Temporal.PlainDate.from({ year: lastYear, month: 12, day: 31 })),
            },
            exceptId,
            tx,
        );

        for (let year = firstYear; year <= lastYear; year++) {
            const taken = others.reduce(
                (sum, other) =>
                    sum +
                    workingDaysInYear(dateFromDb(other.startDate), dateFromDb(other.endDate), year),
                0,
            );
            const requested = workingDaysInYear(period.startDate, period.endDate, year);
            if (taken + requested > limit) {
                conflict(
                    LEAVE_REQUEST_MESSAGES.yearlyLimitExceeded(
                        year,
                        limit,
                        Math.max(limit - taken, 0),
                    ),
                );
            }
        }
    }

    // The direct manager reviews; an employee without one is reviewed by an OWNER. Nobody
    // reviews their own request. Anyone else gets 404.
    private async getReviewableOrThrow(actor: Actor, reviewerId: string, id: string, tx: Tx) {
        const request = await this.repository.getById(actor.companyId, id, tx);
        if (!request) notFound();
        if (request.employeeId === reviewerId) {
            await this.assertCanView(actor, request.employeeId);
            conflict(LEAVE_REQUEST_MESSAGES.SELF_REVIEW);
        }

        const mayReview = (await this.repository.hasManager(
            actor.companyId,
            request.employeeId,
            tx,
        ))
            ? await this.hierarchy.isManager(request.employeeId, reviewerId, actor.companyId)
            : actor.role === "OWNER";
        if (!mayReview) notFound();
        if (request.status !== "PENDING") conflict(LEAVE_REQUEST_MESSAGES.NOT_PENDING);

        return request;
    }

    private async assertCanView(actor: Actor, employeeId: string) {
        const employee = await this.repository.getEmployee(actor.companyId, employeeId);
        if (!employee || !(await this.personalData.mayAccess(actor, employee, "salary", "view"))) {
            notFound();
        }
    }

    private async getActorEmployeeIdOrThrow(actor: Actor) {
        const employeeId = await this.repository.getActorEmployeeId(actor.companyId, actor.userId);
        if (!employeeId) notFound();

        return employeeId;
    }

    private async getUpdatedOrThrow(companyId: string, id: string, tx: Tx) {
        const row = await this.repository.getById(companyId, id, tx);
        if (!row) notFound();

        return serializeLeaveRequest(row);
    }
}

export const leaveRequestService = new LeaveRequestService();
