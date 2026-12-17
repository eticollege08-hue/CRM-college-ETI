import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { ApiError } from "../../src/utils/error.util.js";
import { WORK_DAY_MESSAGES } from "../../src/modules/work-days/work-day.constants.js";
import { WorkDayService } from "../../src/modules/work-days/work-day.service.js";

import type { Role, WorkDayStatus } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { HierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "../../src/modules/payrolls/payroll.service.js";
import type { WorkDayRepository } from "../../src/modules/work-days/work-day.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const DAY_ID = "55555555-5555-4555-8555-555555555555";
const ENTRY_ID = "77777777-7777-4777-8777-777777777777";
const PROJECT_ID = "66666666-6666-4666-8666-666666666666";
const TYPE_ID = "44444444-4444-4444-8444-444444444444";
const createdAt = new Date("2026-11-27T10:00:00.000Z");

const actor = (role: Role = "WORKER") => ({ userId: "account-1", role, companyId: COMPANY_ID });
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function dayRow(
    overrides: Partial<{
        employeeId: string;
        status: WorkDayStatus;
        workDate: string;
        entries: number[];
    }> = {},
) {
    return {
        id: DAY_ID,
        employeeId: overrides.employeeId ?? EMPLOYEE_ID,
        workDate: date(overrides.workDate ?? "2026-11-27"),
        status: overrides.status ?? ("DRAFT" as WorkDayStatus),
        submittedAt: null,
        reviewedById: null,
        reviewedAt: null,
        rejectionReason: null,
        createdAt,
        updatedAt: createdAt,
        entries: (overrides.entries ?? [90]).map((minutes, index) => ({
            id: `${ENTRY_ID.slice(0, -1)}${index}`,
            projectId: PROJECT_ID,
            typeId: TYPE_ID,
            minutes,
            comment: null,
            createdAt,
            updatedAt: createdAt,
            project: { title: "CRM" },
            type: { timeType: { name: "Work", codeName: "work" } },
        })),
    };
}

function makeService() {
    const tx = { tx: true };
    const repository = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        getActorEmployeeId: vi.fn().mockResolvedValue(EMPLOYEE_ID),
        getEmployeeRole: vi.fn().mockResolvedValue("WORKER"),
        hasLeaveOn: vi.fn().mockResolvedValue(false),
        activeTypeExists: vi.fn().mockResolvedValue(true),
        activeProjectOfEmployeeExists: vi.fn().mockResolvedValue(true),
        getDayById: vi.fn().mockResolvedValue(dayRow()),
        findDay: vi.fn().mockResolvedValue(null),
        createDay: vi.fn().mockResolvedValue({ id: DAY_ID, status: "DRAFT" }),
        lockEditable: vi.fn().mockResolvedValue(true),
        getDayMinutes: vi.fn().mockResolvedValue(0),
        findEntry: vi.fn().mockResolvedValue(null),
        getEntryById: vi.fn().mockResolvedValue({
            id: ENTRY_ID,
            workDayId: DAY_ID,
            employeeId: EMPLOYEE_ID,
            projectId: PROJECT_ID,
            typeId: TYPE_ID,
            minutes: 90,
            workDay: { workDate: date("2026-11-27") },
        }),
        createEntry: vi.fn().mockResolvedValue(undefined),
        updateEntry: vi.fn().mockResolvedValue(undefined),
        deleteEntry: vi.fn().mockResolvedValue(undefined),
        transition: vi.fn().mockResolvedValue(true),
        deleteDay: vi.fn().mockResolvedValue(true),
        list: vi.fn().mockResolvedValue([]),
    };
    const hierarchy = { isManager: vi.fn().mockResolvedValue(false) };
    const payrollEntries = { addApprovedDay: vi.fn().mockResolvedValue(undefined) };
    const payrolls = {
        assertMonthOpen: vi.fn().mockResolvedValue(undefined),
        openMonth: vi.fn().mockResolvedValue({ id: "payroll-1" }),
    };
    const personalData = {
        mayAccess: vi.fn().mockResolvedValue(true),
        getSalaryViewScope: vi.fn().mockResolvedValue({ all: true }),
    };
    const service = new WorkDayService(
        repository as unknown as WorkDayRepository,
        hierarchy as unknown as HierarchyService,
        payrollEntries as unknown as PayrollEntryService,
        payrolls as unknown as PayrollService,
        personalData as unknown as EmployeePersonalDataService,
    );

    return { service, repository, hierarchy, payrollEntries, payrolls, personalData, tx };
}

async function expectApiError(promise: Promise<unknown>, status: number, message?: string) {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(status);
    if (message) expect((error as ApiError).message).toBe(message);
}

const log = {
    workDate: date("2026-11-27"),
    projectId: PROJECT_ID,
    typeId: TYPE_ID,
    time: 90,
};

afterEach(() => {
    vi.clearAllMocks();
});

describe("WorkDayService.logTime", () => {
    it("creates the day and the entry, then returns the serialized day", async () => {
        const { service, repository, payrolls, tx } = makeService();

        const result = await service.logTime(actor(), { ...log, comment: "setup" });

        expect(payrolls.assertMonthOpen).toHaveBeenCalledWith(COMPANY_ID, log.workDate, tx);
        expect(repository.createDay).toHaveBeenCalledWith(
            COMPANY_ID,
            EMPLOYEE_ID,
            log.workDate,
            tx,
        );
        expect(repository.lockEditable).toHaveBeenCalledWith(COMPANY_ID, DAY_ID, tx);
        expect(repository.createEntry).toHaveBeenCalledWith(
            COMPANY_ID,
            {
                workDayId: DAY_ID,
                employeeId: EMPLOYEE_ID,
                projectId: PROJECT_ID,
                typeId: TYPE_ID,
                minutes: 90,
                comment: "setup",
            },
            tx,
        );
        expect(result).toMatchObject({
            workDate: "2026-11-27",
            totalMinutes: 90,
            totalTime: "01h 30m",
            entries: [{ time: "01h 30m", projectTitle: "CRM", typeName: "Work" }],
        });
    });

    it("adds the time to an existing entry of the same project and type and appends the comment", async () => {
        const { service, repository, tx } = makeService();
        repository.findDay.mockResolvedValue({ id: DAY_ID, status: "DRAFT" });
        repository.findEntry.mockResolvedValue({ id: ENTRY_ID, minutes: 60, comment: "first" });

        await service.logTime(actor(), { ...log, comment: "second" });

        expect(repository.createDay).not.toHaveBeenCalled();
        expect(repository.createEntry).not.toHaveBeenCalled();
        expect(repository.updateEntry).toHaveBeenCalledWith(
            ENTRY_ID,
            { minutes: 150, comment: "first\nsecond" },
            tx,
        );
    });

    it("keeps the existing comment when the merged log has none", async () => {
        const { service, repository, tx } = makeService();
        repository.findEntry.mockResolvedValue({ id: ENTRY_ID, minutes: 60, comment: "first" });

        await service.logTime(actor(), log);

        expect(repository.updateEntry).toHaveBeenCalledWith(
            ENTRY_ID,
            { minutes: 150, comment: "first" },
            tx,
        );
    });

    it("refuses a day that is already submitted", async () => {
        const { service, repository } = makeService();
        repository.lockEditable.mockResolvedValue(false);

        await expectApiError(
            service.logTime(actor(), log),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.NOT_EDITABLE,
        );
        expect(repository.createEntry).not.toHaveBeenCalled();
    });

    it("refuses more than 24 hours in one day", async () => {
        const { service, repository } = makeService();
        repository.getDayMinutes.mockResolvedValue(1400);

        await expectApiError(
            service.logTime(actor(), log),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.DAY_LIMIT,
        );
    });

    it("refuses a weekday under leave but allows a weekend", async () => {
        const { service, repository } = makeService();
        repository.hasLeaveOn.mockResolvedValue(true);

        await expectApiError(
            service.logTime(actor(), log),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.ON_LEAVE,
        );
        await expect(
            service.logTime(actor(), { ...log, workDate: date("2026-11-28") }),
        ).resolves.toBeDefined();
    });

    it("hides projects the employee does not belong to", async () => {
        const { service, repository } = makeService();
        repository.activeProjectOfEmployeeExists.mockResolvedValue(false);

        await expectApiError(
            service.logTime(actor(), log),
            HttpStatus.NOT_FOUND,
            WORK_DAY_MESSAGES.PROJECT_NOT_FOUND,
        );
    });

    it("lets a closed month refuse the change", async () => {
        const { service, repository, payrolls } = makeService();
        payrolls.assertMonthOpen.mockRejectedValue(new ApiError(HttpStatus.CONFLICT, "closed"));

        await expectApiError(service.logTime(actor(), log), HttpStatus.CONFLICT, "closed");
        expect(repository.createDay).not.toHaveBeenCalled();
    });
});

describe("WorkDayService.updateEntry", () => {
    it("changes the time within the daily limit of the other entries", async () => {
        const { service, repository, tx } = makeService();
        repository.getDayMinutes.mockResolvedValue(600);

        await service.updateEntry(actor(), ENTRY_ID, { time: 120 });

        expect(repository.getDayMinutes).toHaveBeenCalledWith(DAY_ID, ENTRY_ID, tx);
        expect(repository.updateEntry).toHaveBeenCalledWith(
            ENTRY_ID,
            { minutes: 120, comment: undefined, projectId: undefined, typeId: undefined },
            tx,
        );
    });

    it("hides another employee's entry", async () => {
        const { service, repository } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);

        await expectApiError(
            service.updateEntry(actor(), ENTRY_ID, { time: 60 }),
            HttpStatus.NOT_FOUND,
            WORK_DAY_MESSAGES.ENTRY_NOT_FOUND,
        );
    });

    it("needs a type of the new project when the project changes", async () => {
        const { service } = makeService();

        await expectApiError(
            service.updateEntry(actor(), ENTRY_ID, { projectId: OTHER_ID }),
            HttpStatus.UNPROCESSABLE_ENTITY,
            WORK_DAY_MESSAGES.TYPE_REQUIRED_FOR_PROJECT,
        );
    });

    it("refuses to move the entry onto a project and type the day already has", async () => {
        const { service, repository } = makeService();
        repository.findEntry.mockResolvedValue({ id: "other", minutes: 30, comment: null });

        await expectApiError(
            service.updateEntry(actor(), ENTRY_ID, { typeId: OTHER_ID }),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.DUPLICATE,
        );
    });
});

describe("WorkDayService.deleteEntry", () => {
    it("locks the day before deleting the entry", async () => {
        const { service, repository, tx } = makeService();

        await service.deleteEntry(actor(), ENTRY_ID);

        expect(repository.lockEditable).toHaveBeenCalledWith(COMPANY_ID, DAY_ID, tx);
        expect(repository.deleteEntry).toHaveBeenCalledWith(ENTRY_ID, tx);
    });
});

describe("WorkDayService.deleteDay", () => {
    it("lets the employee delete their own draft or rejected day", async () => {
        const { service, repository, tx } = makeService();

        await service.deleteDay(actor(), DAY_ID);

        expect(repository.deleteDay).toHaveBeenCalledWith(
            COMPANY_ID,
            DAY_ID,
            ["DRAFT", "REJECTED"],
            tx,
        );
    });

    it("lets HR delete only a rejected day of someone else", async () => {
        const { service, repository, tx } = makeService();
        repository.getDayById.mockResolvedValue(dayRow({ employeeId: OTHER_ID }));

        await service.deleteDay(actor("HR"), DAY_ID);

        expect(repository.deleteDay).toHaveBeenCalledWith(COMPANY_ID, DAY_ID, ["REJECTED"], tx);
    });

    it("lets a direct manager delete a rejected day and hides it from others", async () => {
        const { service, repository, hierarchy } = makeService();
        repository.getDayById.mockResolvedValue(dayRow({ employeeId: OTHER_ID }));

        await expectApiError(service.deleteDay(actor("MANAGER"), DAY_ID), HttpStatus.NOT_FOUND);
        await expectApiError(service.deleteDay(actor("WORKER"), DAY_ID), HttpStatus.NOT_FOUND);

        hierarchy.isManager.mockResolvedValue(true);
        await service.deleteDay(actor("MANAGER"), DAY_ID);
        expect(repository.deleteDay).toHaveBeenCalledTimes(1);
    });

    it("refuses a day in another status", async () => {
        const { service, repository } = makeService();
        repository.deleteDay.mockResolvedValue(false);

        await expectApiError(
            service.deleteDay(actor(), DAY_ID),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.NOT_DELETABLE,
        );
    });
});

describe("WorkDayService.submit", () => {
    it("submits the own draft day", async () => {
        const { service, repository, payrolls, tx } = makeService();

        await service.submit(actor(), DAY_ID);

        expect(payrolls.assertMonthOpen).toHaveBeenCalledWith(COMPANY_ID, date("2026-11-27"), tx);
        expect(repository.transition).toHaveBeenCalledWith(
            COMPANY_ID,
            DAY_ID,
            "DRAFT",
            { status: "PENDING", submittedAt: expect.any(Date) },
            tx,
        );
    });

    it("refuses a day that has not started yet", async () => {
        const { service, repository } = makeService();
        repository.getDayById.mockResolvedValue(dayRow({ workDate: "2099-01-01" }));

        await expectApiError(
            service.submit(actor(), DAY_ID),
            HttpStatus.UNPROCESSABLE_ENTITY,
            WORK_DAY_MESSAGES.FUTURE_SUBMIT,
        );
    });

    it("refuses an empty day and another employee's day", async () => {
        const { service, repository } = makeService();
        repository.getDayById.mockResolvedValue(dayRow({ entries: [] }));
        await expectApiError(
            service.submit(actor(), DAY_ID),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.NOT_SUBMITTABLE,
        );

        repository.getDayById.mockResolvedValue(dayRow({ employeeId: OTHER_ID }));
        await expectApiError(service.submit(actor(), DAY_ID), HttpStatus.NOT_FOUND);
    });

    it("refuses a day that is no longer a draft", async () => {
        const { service, repository } = makeService();
        repository.transition.mockResolvedValue(false);

        await expectApiError(
            service.submit(actor(), DAY_ID),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.NOT_SUBMITTABLE,
        );
    });
});

describe("WorkDayService review", () => {
    it("approves and counts the day in the payroll of its month", async () => {
        const { service, repository, payrolls, payrollEntries, tx } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);
        repository.getDayById.mockResolvedValue(dayRow({ status: "PENDING" }));

        await service.approve(actor("HR"), DAY_ID);

        expect(repository.transition).toHaveBeenCalledWith(
            COMPANY_ID,
            DAY_ID,
            "PENDING",
            { status: "APPROVED", reviewedById: OTHER_ID, reviewedAt: expect.any(Date) },
            tx,
        );
        expect(payrolls.openMonth).toHaveBeenCalledWith(COMPANY_ID, date("2026-11-27"), tx);
        expect(payrollEntries.addApprovedDay).toHaveBeenCalledWith(
            COMPANY_ID,
            "payroll-1",
            DAY_ID,
            tx,
        );
    });

    it("does not touch payroll when the day is no longer pending", async () => {
        const { service, repository, payrolls } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);
        repository.transition.mockResolvedValue(false);

        await expectApiError(
            service.approve(actor("HR"), DAY_ID),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.NOT_REVIEWABLE,
        );
        expect(payrolls.openMonth).not.toHaveBeenCalled();
    });

    it("refuses self review except for a manager", async () => {
        const { service, repository } = makeService();

        await expectApiError(
            service.approve(actor("HR"), DAY_ID),
            HttpStatus.CONFLICT,
            WORK_DAY_MESSAGES.SELF_REVIEW,
        );

        repository.getEmployeeRole.mockResolvedValue("MANAGER");
        await expect(service.approve(actor("MANAGER"), DAY_ID)).resolves.toBeDefined();
    });

    it("lets only the direct manager review a manager's day", async () => {
        const { service, repository, hierarchy } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);
        repository.getEmployeeRole.mockResolvedValue("MANAGER");

        await expectApiError(service.approve(actor("OWNER"), DAY_ID), HttpStatus.NOT_FOUND);

        hierarchy.isManager.mockResolvedValue(true);
        await expect(service.approve(actor("OWNER"), DAY_ID)).resolves.toBeDefined();
    });

    it("hides days of employees who are not the manager's direct subordinates", async () => {
        const { service, repository } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);

        await expectApiError(
            service.reject(actor("MANAGER"), DAY_ID, { rejectionReason: "no" }),
            HttpStatus.NOT_FOUND,
        );
    });

    it("rejects with a reason", async () => {
        const { service, repository, tx } = makeService();
        repository.getActorEmployeeId.mockResolvedValue(OTHER_ID);

        await service.reject(actor("OWNER"), DAY_ID, { rejectionReason: "Wrong project" });

        expect(repository.transition).toHaveBeenCalledWith(
            COMPANY_ID,
            DAY_ID,
            "PENDING",
            {
                status: "REJECTED",
                reviewedById: OTHER_ID,
                reviewedAt: expect.any(Date),
                rejectionReason: "Wrong project",
            },
            tx,
        );
    });
});

describe("WorkDayService reading", () => {
    it("lists the visible days with filters and a next-page flag", async () => {
        const { service, repository } = makeService();
        repository.list.mockResolvedValue([dayRow(), dayRow()]);

        const result = await service.list(actor("HR"), {
            status: "PENDING",
            from: date("2026-11-01"),
            to: date("2026-11-30"),
            page: 2,
            limit: 1,
        });

        expect(repository.list).toHaveBeenCalledWith(
            {
                companyId: COMPANY_ID,
                employee: {},
                status: "PENDING",
                workDate: { gte: date("2026-11-01"), lte: date("2026-11-30") },
            },
            1,
            2,
        );
        expect(result).toMatchObject({ hasNext: true, page: 2, limit: 1 });
        expect(result.workDays).toHaveLength(1);
    });

    it("refuses an inverted range and an employee the caller may not see", async () => {
        const { service, personalData } = makeService();

        await expectApiError(
            service.list(actor(), {
                from: date("2026-11-30"),
                to: date("2026-11-01"),
                page: 1,
                limit: 25,
            }),
            HttpStatus.UNPROCESSABLE_ENTITY,
        );

        personalData.mayAccess.mockResolvedValue(false);
        await expectApiError(
            service.list(actor(), { employeeId: OTHER_ID, page: 1, limit: 25 }),
            HttpStatus.NOT_FOUND,
        );
        await expectApiError(service.getById(actor(), DAY_ID), HttpStatus.NOT_FOUND);
    });
});
