import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { ApiError } from "../../src/utils/error.util.js";
import { LEAVE_REQUEST_MESSAGES } from "../../src/modules/leave-requests/leave-request.constants.js";
import { LeaveRequestService } from "../../src/modules/leave-requests/leave-request.service.js";

import type { LeaveRequestStatus, Role } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { EventService } from "../../src/modules/events/event.service.js";
import type { HierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import type { LeaveBalanceService } from "../../src/modules/leave-balances/leave-balance.service.js";
import type { LeaveRequestRepository } from "../../src/modules/leave-requests/leave-request.repository.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "../../src/modules/payrolls/payroll.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const MANAGER_ID = "33333333-3333-4333-8333-333333333333";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "44444444-4444-4444-8444-444444444444";
const createdAt = new Date("2026-12-05T10:00:00.000Z");

const actor = (role: Role = "WORKER") => ({ userId: "account-1", role, companyId: COMPANY_ID });
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

function requestRow(
    overrides: Partial<{ employeeId: string; status: LeaveRequestStatus; startDate: string }> = {},
) {
    return {
        id: REQUEST_ID,
        employeeId: overrides.employeeId ?? EMPLOYEE_ID,
        timeTypeId: TYPE_ID,
        startDate: day(overrides.startDate ?? "2026-12-14"),
        endDate: day("2026-12-18"),
        days: 5,
        usedDays: 0,
        status: overrides.status ?? ("PENDING" as LeaveRequestStatus),
        comment: null,
        reviewedById: null,
        reviewedAt: null,
        rejectionReason: null,
        cancelledAt: null,
        createdAt,
        updatedAt: createdAt,
        balance: { timeType: { name: "Paid Time Off", codeName: "paid_time_off" } },
    };
}

function makeService() {
    const tx = { tx: true };
    const repository = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        getActorEmployeeId: vi.fn().mockResolvedValue(EMPLOYEE_ID),
        getEmployee: vi.fn().mockResolvedValue({ id: EMPLOYEE_ID, companyId: COMPANY_ID }),
        getLeaveType: vi.fn().mockResolvedValue({
            name: "Paid Time Off",
            type: "LEAVE",
            isActive: true,
            leavePolicy: {
                hasBalance: true,
                allowNegativeBalance: false,
                isPaid: false,
                payMultiplier: new Prisma.Decimal(0),
            },
        }),
        getBalance: vi.fn().mockResolvedValue({ balance: { toString: () => "10" } }),
        getReservedDays: vi.fn().mockResolvedValue(0),
        getRequestsInRange: vi.fn().mockResolvedValue([]),
        hasOverlap: vi.fn().mockResolvedValue(false),
        getWorkDates: vi.fn().mockResolvedValue([]),
        hasManager: vi.fn().mockResolvedValue(true),
        create: vi.fn().mockResolvedValue(requestRow()),
        getById: vi.fn().mockResolvedValue(requestRow()),
        transition: vi.fn().mockResolvedValue(true),
        list: vi.fn().mockResolvedValue([]),
        getEmployeeAccountId: vi.fn().mockResolvedValue("employee-account"),
    };
    const leaveBalances = { settle: vi.fn() };
    const hierarchy = { isManager: vi.fn().mockResolvedValue(true) };
    const personalData = {
        mayAccess: vi.fn().mockResolvedValue(true),
        getSalaryViewScope: vi.fn().mockResolvedValue({ all: true }),
    };
    const undo = vi.fn().mockResolvedValue(undefined);
    const events = {
        createLeaveEvent: vi.fn().mockResolvedValue(undo),
        deleteLeaveEvent: vi.fn().mockResolvedValue(undo),
    };
    const payrolls = { assertMonthOpen: vi.fn().mockResolvedValue(undefined) };
    const payrollEntries = {
        addPaidLeave: vi.fn(),
        removePaidLeave: vi.fn(),
    };
    const service = new LeaveRequestService(
        repository as unknown as LeaveRequestRepository,
        leaveBalances as unknown as LeaveBalanceService,
        hierarchy as unknown as HierarchyService,
        personalData as unknown as EmployeePersonalDataService,
        events as unknown as EventService,
        payrolls as unknown as PayrollService,
        payrollEntries as unknown as PayrollEntryService,
    );

    return {
        events,
        hierarchy,
        leaveBalances,
        payrollEntries,
        payrolls,
        personalData,
        repository,
        service,
        tx,
        undo,
    };
}

const createInput = { timeTypeId: TYPE_ID, startDate: "2026-12-14", endDate: "2026-12-20" };

describe("LeaveRequestService", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-05T10:00:00.000Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    describe("create", () => {
        it("creates a pending request for the caller counting Mon–Fri days", async () => {
            const { leaveBalances, repository, service, tx } = makeService();

            await expect(
                service.create(actor(), { ...createInput, comment: "Trip" }),
            ).resolves.toMatchObject({
                id: REQUEST_ID,
                startDate: "2026-12-14",
                endDate: "2026-12-18",
                name: "Paid Time Off",
            });

            expect(leaveBalances.settle).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID },
                tx,
            );
            expect(repository.create).toHaveBeenCalledWith(
                COMPANY_ID,
                {
                    employeeId: EMPLOYEE_ID,
                    timeTypeId: TYPE_ID,
                    startDate: day("2026-12-14"),
                    endDate: day("2026-12-20"),
                    days: 5,
                    comment: "Trip",
                },
                tx,
            );
        });

        it.each([
            [
                "an end before the start",
                { startDate: "2026-12-14", endDate: "2026-12-13" },
                LEAVE_REQUEST_MESSAGES.INVALID_RANGE,
            ],
            [
                "only a weekend",
                { startDate: "2026-12-12", endDate: "2026-12-13" },
                LEAVE_REQUEST_MESSAGES.NO_WORKING_DAYS,
            ],
            [
                "more than 366 days",
                { startDate: "2026-12-14", endDate: "2027-12-15" },
                LEAVE_REQUEST_MESSAGES.TOO_LONG,
            ],
        ])("rejects %s with 422", async (_name, dates, message) => {
            const { repository, service } = makeService();

            await expect(
                service.create(actor(), { timeTypeId: TYPE_ID, ...dates }),
            ).rejects.toMatchObject({
                status: HttpStatus.UNPROCESSABLE_ENTITY,
                message,
            });
            expect(repository.transaction).not.toHaveBeenCalled();
        });

        it("returns 404 for an unknown type and 422 for a WORK type", async () => {
            const { repository, service } = makeService();
            repository.getLeaveType.mockResolvedValueOnce(null);
            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });

            repository.getLeaveType.mockResolvedValueOnce({
                type: "WORK",
                isActive: true,
                leavePolicy: null,
            });
            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.UNPROCESSABLE_ENTITY,
                message: LEAVE_REQUEST_MESSAGES.NOT_LEAVE_TYPE,
            });
        });

        it("refuses an inactive type with 409", async () => {
            const { repository, service } = makeService();
            repository.getLeaveType.mockResolvedValue({
                type: "LEAVE",
                isActive: false,
                leavePolicy: null,
            });

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.TYPE_INACTIVE,
            });
        });

        it("refuses overlapping leave with 409", async () => {
            const { repository, service } = makeService();
            repository.hasOverlap.mockResolvedValue(true);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.OVERLAP,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("refuses weekday work in the period but allows weekend work", async () => {
            const { repository, service } = makeService();
            // Sunday 2026-12-20.
            repository.getWorkDates.mockResolvedValueOnce([new Date("2026-12-20T00:00:00.000Z")]);
            await expect(service.create(actor(), createInput)).resolves.toBeDefined();

            // Monday 2026-12-14.
            repository.getWorkDates.mockResolvedValueOnce([new Date("2026-12-14T00:00:00.000Z")]);
            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.WORK_TIME_CONFLICT,
            });
            expect(repository.getWorkDates.mock.calls[0]?.slice(2, 4)).toEqual([
                new Date("2026-12-14T00:00:00.000Z"),
                new Date("2026-12-20T00:00:00.000Z"),
            ]);
        });

        it("counts other approved days against the balance", async () => {
            const { repository, service } = makeService();
            repository.getReservedDays.mockResolvedValue(6);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.INSUFFICIENT_BALANCE,
            });
            expect(repository.getReservedDays).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                TYPE_ID,
                null,
                expect.anything(),
            );
        });

        it.each([
            ["a type without balance", { hasBalance: false, allowNegativeBalance: false }],
            ["a type that may go negative", { hasBalance: true, allowNegativeBalance: true }],
        ])("does not check the balance for %s", async (_name, leavePolicy) => {
            const { repository, service } = makeService();
            repository.getLeaveType.mockResolvedValue({
                type: "LEAVE",
                isActive: true,
                leavePolicy,
            });
            repository.getBalance.mockResolvedValue({ balance: { toString: () => "0" } });

            await expect(service.create(actor(), createInput)).resolves.toBeDefined();
            expect(repository.getBalance).not.toHaveBeenCalled();
        });
    });

    describe("review", () => {
        function asManager() {
            const made = makeService();
            made.repository.getActorEmployeeId.mockResolvedValue(MANAGER_ID);
            return made;
        }

        it("lets the direct manager approve after rechecking the balance and work time", async () => {
            const { hierarchy, leaveBalances, repository, service, tx } = asManager();

            await service.approve(actor("MANAGER"), REQUEST_ID);

            expect(hierarchy.isManager).toHaveBeenCalledWith(EMPLOYEE_ID, MANAGER_ID, COMPANY_ID);
            expect(repository.getWorkDates).toHaveBeenCalled();
            expect(repository.getReservedDays).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                TYPE_ID,
                REQUEST_ID,
                tx,
            );
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                REQUEST_ID,
                "PENDING",
                expect.objectContaining({ status: "APPROVED", reviewedById: MANAGER_ID }),
                tx,
            );
            // Once before the checks, once to consume days that have already come.
            expect(leaveBalances.settle).toHaveBeenCalledTimes(2);
        });

        it("puts approved leave in the calendar as whole Kyiv days owned by the employee", async () => {
            const { events, service, tx } = asManager();

            await service.approve(actor("MANAGER"), REQUEST_ID);

            expect(events.createLeaveEvent).toHaveBeenCalledWith(
                {
                    leaveRequestId: REQUEST_ID,
                    companyId: COMPANY_ID,
                    ownerAccountId: "employee-account",
                    employeeId: EMPLOYEE_ID,
                    type: "VACATION",
                    title: "Paid Time Off",
                    description: "",
                    startsAt: new Date("2026-12-13T22:00:00.000Z"),
                    endsAt: new Date("2026-12-18T22:00:00.000Z"),
                    timeZone: "Europe/Kyiv",
                },
                tx,
            );
        });

        it("takes the Google copy back when the approval fails afterwards", async () => {
            const { events, repository, service, undo } = asManager();
            repository.getById.mockResolvedValueOnce(requestRow()).mockResolvedValueOnce(null);

            await expect(service.approve(actor("MANAGER"), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(events.createLeaveEvent).toHaveBeenCalled();
            expect(undo).toHaveBeenCalledTimes(1);
        });

        it("hides the request from anyone but the direct manager", async () => {
            const { hierarchy, repository, service } = asManager();
            hierarchy.isManager.mockResolvedValue(false);

            await expect(service.approve(actor("OWNER"), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("lets an OWNER review employees without a manager, and only an OWNER", async () => {
            const { repository, service } = asManager();
            repository.hasManager.mockResolvedValue(false);

            await expect(
                service.reject(actor("HR"), REQUEST_ID, { rejectionReason: "No" }),
            ).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            await expect(
                service.reject(actor("OWNER"), REQUEST_ID, { rejectionReason: "No" }),
            ).resolves.toBeDefined();
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                REQUEST_ID,
                "PENDING",
                expect.objectContaining({ status: "REJECTED", rejectionReason: "No" }),
                expect.anything(),
            );
        });

        it("refuses to review your own request with 409", async () => {
            const { repository, service } = makeService();

            await expect(service.approve(actor("OWNER"), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.SELF_REVIEW,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("refuses a request that is not pending with 409", async () => {
            const { repository, service } = asManager();
            repository.getById.mockResolvedValue(requestRow({ status: "APPROVED" }));

            await expect(service.approve(actor("MANAGER"), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.NOT_PENDING,
            });
        });

        it("refuses approval when the balance is no longer enough", async () => {
            const { repository, service } = asManager();
            repository.getBalance.mockResolvedValue({ balance: { toString: () => "4" } });

            await expect(service.approve(actor("MANAGER"), REQUEST_ID)).rejects.toMatchObject({
                message: LEAVE_REQUEST_MESSAGES.INSUFFICIENT_BALANCE,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });
    });

    describe("yearly limit", () => {
        function withLimit(limit: number) {
            const made = makeService();
            made.repository.getLeaveType.mockResolvedValue({
                name: "Unpaid Leave",
                type: "LEAVE",
                isActive: true,
                leavePolicy: {
                    hasBalance: false,
                    allowNegativeBalance: false,
                    isPaid: false,
                    payMultiplier: new Prisma.Decimal(0),
                    yearlyLimit: new Prisma.Decimal(limit),
                },
            });
            return made;
        }
        const taken = (startDate: string, endDate: string) => ({
            startDate: day(startDate),
            endDate: day(endDate),
        });

        it("counts pending, approved and completed days of the year on create", async () => {
            const { repository, service, tx } = withLimit(15);
            // Ten weekdays already held, five requested: exactly the limit.
            repository.getRequestsInRange.mockResolvedValue([taken("2026-11-02", "2026-11-13")]);

            await expect(service.create(actor(), createInput)).resolves.toBeDefined();
            expect(repository.getRequestsInRange).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID, timeTypeId: TYPE_ID },
                ["PENDING", "APPROVED", "COMPLETED"],
                { from: day("2026-01-01"), to: day("2026-12-31") },
                null,
                tx,
            );
        });

        it("refuses a request that goes past the limit and says how much is left", async () => {
            const { repository, service } = withLimit(15);
            repository.getRequestsInRange.mockResolvedValue([taken("2026-11-02", "2026-11-16")]);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.yearlyLimitExceeded(2026, 15, 4),
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("checks each year a request crossing New Year touches", async () => {
            const { repository, service } = withLimit(12);
            // 2027-01-11 – 2027-01-19 holds seven weekdays of 2027.
            repository.getRequestsInRange.mockResolvedValue([taken("2027-01-11", "2027-01-19")]);

            // Four weekdays fall in 2026 (fine) and six in 2027 (7 + 6 > 12).
            await expect(
                service.create(actor(), {
                    timeTypeId: TYPE_ID,
                    startDate: "2026-12-28",
                    endDate: "2027-01-08",
                }),
            ).rejects.toMatchObject({
                message: LEAVE_REQUEST_MESSAGES.yearlyLimitExceeded(2027, 12, 5),
            });
            expect(repository.getRequestsInRange).toHaveBeenCalledWith(
                COMPANY_ID,
                expect.anything(),
                expect.anything(),
                { from: day("2026-01-01"), to: day("2027-12-31") },
                null,
                expect.anything(),
            );
        });

        it("rechecks on approval against approved and completed days only", async () => {
            const { repository, service, tx } = withLimit(8);
            repository.getActorEmployeeId.mockResolvedValue(MANAGER_ID);
            repository.getRequestsInRange.mockResolvedValue([taken("2026-12-01", "2026-12-04")]);

            await expect(service.approve(actor("MANAGER"), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.yearlyLimitExceeded(2026, 8, 4),
            });
            expect(repository.getRequestsInRange).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID, timeTypeId: TYPE_ID },
                ["APPROVED", "COMPLETED"],
                { from: day("2026-01-01"), to: day("2026-12-31") },
                REQUEST_ID,
                tx,
            );
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("does not look at other requests when the type has no limit", async () => {
            const { repository, service } = makeService();

            await service.create(actor(), createInput);

            expect(repository.getRequestsInRange).not.toHaveBeenCalled();
        });
    });

    describe("cancel", () => {
        it.each([
            ["a pending request", requestRow()],
            ["an approved request before its first day", requestRow({ status: "APPROVED" })],
        ])("cancels %s", async (_name, row) => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(row);

            await service.cancel(actor(), REQUEST_ID);

            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                REQUEST_ID,
                row.status,
                expect.objectContaining({ status: "CANCELLED" }),
                expect.anything(),
            );
        });

        it("removes the absence from the calendar", async () => {
            const { events, repository, service, tx } = makeService();
            repository.getById.mockResolvedValue(requestRow({ status: "APPROVED" }));

            await service.cancel(actor(), REQUEST_ID);

            expect(events.deleteLeaveEvent).toHaveBeenCalledWith(REQUEST_ID, COMPANY_ID, tx);
        });

        it("refuses an approved request that has started", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(
                requestRow({ status: "APPROVED", startDate: "2026-12-05" }),
            );

            await expect(service.cancel(actor(), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_REQUEST_MESSAGES.NOT_CANCELLABLE,
            });
        });

        it("hides another employee's request", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(requestRow({ employeeId: MANAGER_ID }));

            await expect(service.cancel(actor(), REQUEST_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });

    describe("reading", () => {
        it("lists what the caller may see, filtered by status and days", async () => {
            const { personalData, repository, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue({
                all: false,
                employeeId: MANAGER_ID,
                includeSubordinates: true,
            });
            repository.list.mockResolvedValue([requestRow(), requestRow()]);

            const result = await service.list(actor("MANAGER"), {
                status: "PENDING",
                from: "2026-12-01",
                to: "2026-12-31",
                page: 1,
                limit: 1,
            });

            expect(repository.list.mock.calls[0]?.[1]).toEqual({
                balance: {
                    employee: {
                        OR: [
                            { id: MANAGER_ID },
                            { managers: { some: { employeeId: MANAGER_ID } } },
                        ],
                    },
                },
                status: "PENDING",
                startDate: { lte: day("2026-12-31") },
                endDate: { gte: day("2026-12-01") },
            });
            expect(result).toMatchObject({ hasNext: true, page: 1, limit: 1 });
            expect(result.leaveRequests).toHaveLength(1);
        });

        it("hides an employee the caller may not see", async () => {
            const { personalData, service } = makeService();
            personalData.mayAccess.mockResolvedValue(false);

            await expect(
                service.list(actor(), { employeeId: MANAGER_ID, page: 1, limit: 25 }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        });

        it("settles the employee before returning one request", async () => {
            const { leaveBalances, service } = makeService();

            await expect(service.getById(actor(), REQUEST_ID)).resolves.toMatchObject({
                id: REQUEST_ID,
                days: 5,
            });
            expect(leaveBalances.settle).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID },
                expect.anything(),
            );
        });
    });

    describe("paid leave in payroll", () => {
        const paidType = {
            name: "Paid Time Off",
            type: "LEAVE",
            isActive: true,
            leavePolicy: {
                hasBalance: true,
                allowNegativeBalance: false,
                isPaid: true,
                payMultiplier: new Prisma.Decimal("0.8"),
            },
        };
        // Mon 2026-12-14 – Sun 2026-12-20: five weekdays.
        const weekdays = ["14", "15", "16", "17", "18"].map(
            (day) => new Date(`2026-12-${day}T00:00:00.000Z`),
        );

        it("hands every weekday to payroll when approved, without opening months", async () => {
            const { payrollEntries, repository, service, tx } = makeService();
            repository.getLeaveType.mockResolvedValue(paidType);
            repository.getActorEmployeeId.mockResolvedValue(MANAGER_ID);

            await service.approve(actor("MANAGER"), REQUEST_ID);

            expect(payrollEntries.addPaidLeave).toHaveBeenCalledWith(
                COMPANY_ID,
                {
                    leaveRequestId: REQUEST_ID,
                    employeeId: EMPLOYEE_ID,
                    timeTypeId: TYPE_ID,
                    typeName: "Paid Time Off",
                    payMultiplier: new Prisma.Decimal("0.8"),
                    days: weekdays,
                },
                tx,
            );
        });

        it("leaves payroll alone for unpaid leave", async () => {
            const { payrollEntries, payrolls, repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(MANAGER_ID);

            await service.approve(actor("MANAGER"), REQUEST_ID);
            await service.create(actor(), createInput);

            expect(payrolls.assertMonthOpen).not.toHaveBeenCalled();
            expect(payrollEntries.addPaidLeave).not.toHaveBeenCalled();
        });

        it("refuses paid leave requested into a closed month", async () => {
            const { payrolls, repository, service, tx } = makeService();
            repository.getLeaveType.mockResolvedValue(paidType);
            payrolls.assertMonthOpen.mockRejectedValueOnce(
                new ApiError(HttpStatus.CONFLICT, "closed"),
            );

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: "closed",
            });
            expect(payrolls.assertMonthOpen).toHaveBeenCalledWith(
                COMPANY_ID,
                new Date("2026-12-01T00:00:00.000Z"),
                tx,
            );
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("takes the days out of payroll when an approved request is cancelled", async () => {
            const { payrollEntries, repository, service, tx } = makeService();
            repository.getById.mockResolvedValueOnce(requestRow({ status: "APPROVED" }));

            await service.cancel(actor(), REQUEST_ID);

            expect(payrollEntries.removePaidLeave).toHaveBeenCalledWith(COMPANY_ID, REQUEST_ID, tx);
        });

        it("does not touch payroll when a pending request is cancelled", async () => {
            const { payrollEntries, service } = makeService();

            await service.cancel(actor(), REQUEST_ID);

            expect(payrollEntries.removePaidLeave).not.toHaveBeenCalled();
        });
    });
});
