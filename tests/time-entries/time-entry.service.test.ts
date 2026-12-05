import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_ENTRY_MESSAGES } from "../../src/modules/time-entries/time-entry.constants.js";
import { TimeEntryService } from "../../src/modules/time-entries/time-entry.service.js";

import type { Prisma, Role, TimeEntryStatus } from "@prisma/client";
import type { HierarchyService } from "../../src/modules/hierarchy/hierarchy.service.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PayrollService } from "../../src/modules/payrolls/payroll.service.js";
import type { TimeEntryRepository } from "../../src/modules/time-entries/time-entry.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ENTRY_ID = "11111111-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const ACTOR_EMPLOYEE_ID = "33333333-3333-4333-8333-333333333333";
const TYPE_ID = "44444444-4444-4444-8444-444444444444";
const PROJECT_ID = "66666666-6666-4666-8666-666666666666";
const tx = {} as Prisma.TransactionClient;
const NOW = new Date("2026-11-27T12:00:00.000Z");

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
// Friday.
const WORK_DATE = day("2026-11-27");

function actor(role: Role = "OWNER") {
    return { userId: "user-1", role, companyId: COMPANY_ID };
}

function entry(status: TimeEntryStatus = "DRAFT", employeeId = EMPLOYEE_ID) {
    return {
        id: ENTRY_ID,
        employeeId,
        typeId: TYPE_ID,
        projectId: PROJECT_ID,
        workDate: WORK_DATE,
        minutes: 60,
        status,
        rejectionReason: status === "REJECTED" ? "Wrong project" : null,
        approvedAt: null,
        approvedById: null,
        createdAt: NOW,
        updatedAt: NOW,
    };
}

// Responses carry the work date as a plain calendar day.
const serialized = (value: ReturnType<typeof entry>) => ({
    ...value,
    workDate: value.workDate.toISOString().slice(0, 10),
});

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        getActorEmployeeId: vi.fn().mockResolvedValue(ACTOR_EMPLOYEE_ID),
        getEmployeeRole: vi.fn().mockResolvedValue(null),
        employeeExists: vi.fn().mockResolvedValue(true),
        activeTypeExists: vi.fn().mockResolvedValue(true),
        activeProjectOfEmployeeExists: vi.fn().mockResolvedValue(true),
        getById: vi.fn(),
        hasDuplicate: vi.fn().mockResolvedValue(false),
        getDayMinutes: vi.fn().mockResolvedValue(0),
        hasLeaveOn: vi.fn().mockResolvedValue(false),
        listByDate: vi.fn(),
        create: vi.fn().mockResolvedValue(entry()),
        update: vi.fn().mockResolvedValue(true),
        deleteDraft: vi.fn().mockResolvedValue(true),
        transition: vi.fn().mockResolvedValue(true),
    };
    const hierarchy = { isManager: vi.fn().mockResolvedValue(false) };
    const payrollEntries = {
        addApprovedTime: vi.fn().mockResolvedValue(true),
        isPeriodOpen: vi.fn().mockResolvedValue(true),
    };
    const payrolls = { ensurePayrollAt: vi.fn().mockResolvedValue({ id: "payroll-1" }) };
    const service = new TimeEntryService(
        repository as unknown as TimeEntryRepository,
        hierarchy as unknown as HierarchyService,
        payrollEntries as unknown as PayrollEntryService,
        payrolls as unknown as PayrollService,
    );

    return { repository, hierarchy, payrollEntries, payrolls, service };
}

const createInput = {
    employeeId: EMPLOYEE_ID,
    typeId: TYPE_ID,
    projectId: PROJECT_ID,
    workDate: WORK_DATE,
    minutes: 437,
};
const slot = { workDate: WORK_DATE, projectId: PROJECT_ID, typeId: TYPE_ID };

describe("TimeEntryService", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    describe("create", () => {
        it("creates a DRAFT entry after checks inside the transaction", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.create.mockResolvedValue(entry());

            await expect(service.create(actor(), createInput)).resolves.toEqual({
                ...entry(),
                workDate: "2026-11-27",
            });
            expect(repository.employeeExists).toHaveBeenCalledWith(COMPANY_ID, EMPLOYEE_ID, tx);
            expect(repository.activeTypeExists).toHaveBeenCalledWith(
                COMPANY_ID,
                PROJECT_ID,
                TYPE_ID,
                tx,
            );
            expect(repository.activeProjectOfEmployeeExists).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                PROJECT_ID,
                tx,
            );
            expect(repository.hasDuplicate).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                slot,
                null,
                tx,
            );
            expect(repository.getDayMinutes).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                WORK_DATE,
                null,
                tx,
            );
            expect(repository.hasLeaveOn).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                [WORK_DATE],
                tx,
            );
            expect(repository.create).toHaveBeenCalledWith(COMPANY_ID, createInput, tx);
        });

        it("rejects a second entry of the same day, project and type with 409", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.hasDuplicate.mockResolvedValue(true);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.DUPLICATE,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("accepts up to 24 hours a day and rejects one minute more", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getDayMinutes.mockResolvedValue(1440 - 437);

            await expect(service.create(actor(), createInput)).resolves.toBeDefined();

            repository.getDayMinutes.mockResolvedValue(1440 - 436);
            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.DAY_LIMIT,
            });
            expect(repository.create).toHaveBeenCalledTimes(1);
        });

        it("allows weekend work under leave without asking for leave", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.hasLeaveOn.mockResolvedValue(true);

            await service.create(actor(), { ...createInput, workDate: day("2026-11-28") });

            expect(repository.hasLeaveOn).not.toHaveBeenCalled();
            expect(repository.create).toHaveBeenCalled();
        });

        it("rejects work on a weekday under leave with 409", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.hasLeaveOn.mockResolvedValue(true);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.ON_LEAVE,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("rejects an employee of another company", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.employeeExists.mockResolvedValue(false);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: TIME_ENTRY_MESSAGES.EMPLOYEE_NOT_FOUND,
            });
        });

        it("rejects a time type of another project or an inactive one", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.activeTypeExists.mockResolvedValue(false);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("rejects a project of another company, an inactive one or one the employee is not on", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.activeProjectOfEmployeeExists.mockResolvedValue(false);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: TIME_ENTRY_MESSAGES.PROJECT_NOT_FOUND,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it.each(["OWNER", "HR", "MANAGER", "WORKER"] as const)(
            "does not let %s log hours for another employee",
            async (role) => {
                const { repository, hierarchy, service } = makeService();
                hierarchy.isManager.mockResolvedValue(true);

                await expect(service.create(actor(role), createInput)).rejects.toMatchObject({
                    status: HttpStatus.NOT_FOUND,
                });
                expect(repository.transaction).not.toHaveBeenCalled();
            },
        );

        it.each(["OWNER", "HR", "MANAGER", "WORKER"] as const)(
            "lets %s log their own hours",
            async (role) => {
                const { repository, service } = makeService();
                repository.create.mockResolvedValue(entry("DRAFT", ACTOR_EMPLOYEE_ID));

                await service.create(actor(role), {
                    ...createInput,
                    employeeId: ACTOR_EMPLOYEE_ID,
                });

                expect(repository.create).toHaveBeenCalled();
            },
        );
    });

    describe("update", () => {
        const next = { workDate: day("2026-11-26"), minutes: 90 };

        it("updates a DRAFT entry and excludes it from the day checks", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValueOnce(entry()).mockResolvedValueOnce(entry());

            await service.update(actor(), ENTRY_ID, next);

            expect(repository.hasDuplicate).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                { ...slot, workDate: next.workDate },
                ENTRY_ID,
                tx,
            );
            expect(repository.getDayMinutes).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                next.workDate,
                ENTRY_ID,
                tx,
            );
            expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, next, tx);
        });

        it("lets a draft move to another own project together with a type of that project", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            const data = {
                ...next,
                projectId: "77777777-7777-4777-8777-777777777777",
                typeId: "55555555-5555-4555-8555-555555555555",
            };

            await service.update(actor(), ENTRY_ID, data);

            expect(repository.activeProjectOfEmployeeExists).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                data.projectId,
                tx,
            );
            expect(repository.activeTypeExists).toHaveBeenCalledWith(
                COMPANY_ID,
                data.projectId,
                data.typeId,
                tx,
            );
            expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, data, tx);
        });

        it("requires a type of the new project when the project changes", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());

            await expect(
                service.update(actor(), ENTRY_ID, {
                    ...next,
                    projectId: "77777777-7777-4777-8777-777777777777",
                }),
            ).rejects.toMatchObject({
                status: HttpStatus.UNPROCESSABLE_ENTITY,
                message: TIME_ENTRY_MESSAGES.TYPE_REQUIRED_FOR_PROJECT,
            });
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("accepts the entry's own project again without asking for a new type", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());

            await service.update(actor(), ENTRY_ID, { ...next, projectId: PROJECT_ID });

            expect(repository.activeProjectOfEmployeeExists).not.toHaveBeenCalled();
            expect(repository.update).toHaveBeenCalled();
        });

        it("keeps the current project when none is sent", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());

            await service.update(actor(), ENTRY_ID, next);

            expect(repository.activeProjectOfEmployeeExists).not.toHaveBeenCalled();
        });

        it("rejects moving an entry to a missing or inactive project", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            repository.activeProjectOfEmployeeExists.mockResolvedValue(false);

            await expect(
                service.update(actor(), ENTRY_ID, {
                    ...next,
                    projectId: "77777777-7777-4777-8777-777777777777",
                    typeId: TYPE_ID,
                }),
            ).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: TIME_ENTRY_MESSAGES.PROJECT_NOT_FOUND,
            });
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("lets a draft change its time type to an active type of its project", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            const data = { ...next, typeId: "55555555-5555-4555-8555-555555555555" };

            await service.update(actor(), ENTRY_ID, data);

            expect(repository.activeTypeExists).toHaveBeenCalledWith(
                COMPANY_ID,
                PROJECT_ID,
                data.typeId,
                tx,
            );
            expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, data, tx);
        });

        it("rejects an inactive time type or one of another project on update", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            repository.activeTypeExists.mockResolvedValue(false);

            await expect(
                service.update(actor(), ENTRY_ID, { ...next, typeId: TYPE_ID }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("does not look up a type when the update keeps it", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());

            await service.update(actor(), ENTRY_ID, next);

            expect(repository.activeTypeExists).not.toHaveBeenCalled();
        });

        it("returns a REJECTED entry to DRAFT with cleared metadata", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            const updated = { ...entry(), ...next };
            repository.getById
                .mockResolvedValueOnce(entry("REJECTED"))
                .mockResolvedValueOnce(updated);

            await expect(service.update(actor(), ENTRY_ID, next)).resolves.toEqual(
                serialized(updated),
            );
            expect(repository.update).toHaveBeenCalled();
        });

        it.each(["PENDING", "APPROVED"] as const)("rejects editing a %s entry", async (status) => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry(status));

            await expect(service.update(actor(), ENTRY_ID, next)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.NOT_EDITABLE,
            });
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("rejects an update that would duplicate another entry of the day", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            repository.hasDuplicate.mockResolvedValue(true);

            await expect(service.update(actor(), ENTRY_ID, next)).rejects.toMatchObject({
                message: TIME_ENTRY_MESSAGES.DUPLICATE,
            });
        });

        it("checks the day limit with the kept day and the new minutes", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            repository.getDayMinutes.mockResolvedValue(1000);

            await expect(service.update(actor(), ENTRY_ID, { minutes: 441 })).rejects.toMatchObject(
                { message: TIME_ENTRY_MESSAGES.DAY_LIMIT },
            );
            expect(repository.getDayMinutes).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                WORK_DATE,
                ENTRY_ID,
                tx,
            );
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("reports a status change that raced the update", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            repository.update.mockResolvedValue(false);

            await expect(service.update(actor(), ENTRY_ID, next)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
            });
        });

        it("returns 404 for an entry of another company", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(null);

            await expect(service.update(actor(), ENTRY_ID, next)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });

    describe("delete", () => {
        it("hard-deletes a DRAFT entry", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());

            await service.delete(actor(), ENTRY_ID);

            expect(repository.deleteDraft).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx);
        });

        it.each(["PENDING", "APPROVED", "REJECTED"] as const)(
            "rejects deleting a %s entry",
            async (status) => {
                const { repository, service } = makeService();
                repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
                repository.getById.mockResolvedValue(entry(status));

                await expect(service.delete(actor(), ENTRY_ID)).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: TIME_ENTRY_MESSAGES.NOT_DELETABLE,
                });
                expect(repository.deleteDraft).not.toHaveBeenCalled();
            },
        );
    });

    describe("only the author changes an entry", () => {
        it.each(["OWNER", "HR", "MANAGER"] as const)(
            "does not let %s edit, delete or submit an employee's entry",
            async (role) => {
                const { repository, hierarchy, service } = makeService();
                hierarchy.isManager.mockResolvedValue(true);
                repository.getById.mockResolvedValue(entry());
                await expect(
                    service.update(actor(role), ENTRY_ID, { minutes: 30 }),
                ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
                await expect(service.delete(actor(role), ENTRY_ID)).rejects.toMatchObject({
                    status: HttpStatus.NOT_FOUND,
                });
                await expect(service.submit(actor(role), ENTRY_ID)).rejects.toMatchObject({
                    status: HttpStatus.NOT_FOUND,
                });
                expect(repository.update).not.toHaveBeenCalled();
                expect(repository.deleteDraft).not.toHaveBeenCalled();
                expect(repository.transition).not.toHaveBeenCalled();
            },
        );

        it("still lets a direct manager read and approve the subordinate's entry", async () => {
            const { repository, hierarchy, service } = makeService();
            hierarchy.isManager.mockResolvedValue(true);
            repository.getById
                .mockResolvedValueOnce(entry("PENDING"))
                .mockResolvedValueOnce(entry("PENDING"))
                .mockResolvedValueOnce(entry("APPROVED"));

            await expect(service.getById(actor("MANAGER"), ENTRY_ID)).resolves.toMatchObject({
                status: "PENDING",
            });
            await expect(service.approve(actor("MANAGER"), ENTRY_ID)).resolves.toMatchObject({
                status: "APPROVED",
            });
        });
    });

    describe("getById", () => {
        it("returns the entry with status and review metadata", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(entry("REJECTED"));

            await expect(service.getById(actor(), ENTRY_ID)).resolves.toMatchObject({
                status: "REJECTED",
                rejectionReason: "Wrong project",
            });
            expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID);
        });

        it("hides another company's entry and another employee's entry from a WORKER", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValueOnce(null);
            await expect(service.getById(actor(), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });

            repository.getById.mockResolvedValueOnce(entry());
            await expect(service.getById(actor("WORKER"), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });

    describe("status transitions", () => {
        it("submits DRAFT -> PENDING and clears review metadata", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById
                .mockResolvedValueOnce(entry())
                .mockResolvedValueOnce(entry("PENDING"));

            await expect(service.submit(actor(), ENTRY_ID)).resolves.toMatchObject({
                status: "PENDING",
            });
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ENTRY_ID,
                "DRAFT",
                { status: "PENDING", rejectionReason: null, approvedAt: null, approvedById: null },
                tx,
            );
        });

        it("rejects submitting a non-DRAFT entry", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry("PENDING"));
            repository.transition.mockResolvedValue(false);

            await expect(service.submit(actor(), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.NOT_SUBMITTABLE,
            });
        });

        it("refuses approval when no payroll covers the entry, so hours never stay unlinked", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getById.mockResolvedValue(entry("PENDING"));
            payrollEntries.addApprovedTime.mockResolvedValue(false);

            await expect(service.approve(actor("HR"), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.NO_PAYROLL,
            });
        });

        it("approves PENDING -> APPROVED with the reviewer taken from the JWT account", async () => {
            const { repository, payrollEntries, payrolls, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(entry("PENDING"))
                .mockResolvedValueOnce(entry("APPROVED"));

            await service.approve(actor("HR"), ENTRY_ID);

            expect(repository.getActorEmployeeId).toHaveBeenCalledWith(COMPANY_ID, "user-1");
            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ENTRY_ID,
                "PENDING",
                {
                    status: "APPROVED",
                    approvedAt: NOW,
                    approvedById: ACTOR_EMPLOYEE_ID,
                    rejectionReason: null,
                },
                tx,
            );
            // Start of the Kyiv work day.
            expect(payrolls.ensurePayrollAt).toHaveBeenCalledWith(
                COMPANY_ID,
                new Date("2026-11-26T22:00:00.000Z"),
                tx,
            );
            expect(payrollEntries.addApprovedTime).toHaveBeenCalledWith(
                COMPANY_ID,
                entry("PENDING"),
                tx,
            );
        });

        it("rejects PENDING -> REJECTED storing the reason without approval metadata", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(entry("PENDING"))
                .mockResolvedValueOnce(entry("REJECTED"));

            await service.reject(actor(), ENTRY_ID, { rejectionReason: "Wrong project" });

            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ENTRY_ID,
                "PENDING",
                {
                    status: "REJECTED",
                    rejectionReason: "Wrong project",
                    approvedAt: null,
                    approvedById: null,
                },
                tx,
            );
            expect(payrollEntries.addApprovedTime).not.toHaveBeenCalled();
        });

        it.each(["approve", "reject"] as const)(
            "rejects %s for an entry that is not PENDING",
            async (method) => {
                const { repository, service } = makeService();
                repository.getById.mockResolvedValue(entry("APPROVED"));
                repository.transition.mockResolvedValue(false);

                const run =
                    method === "approve"
                        ? service.approve(actor(), ENTRY_ID)
                        : service.reject(actor(), ENTRY_ID, { rejectionReason: "x" });

                await expect(run).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: TIME_ENTRY_MESSAGES.NOT_REVIEWABLE,
                });
            },
        );

        it("forbids reviewing one's own entry", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(entry("PENDING", ACTOR_EMPLOYEE_ID));

            await expect(service.approve(actor(), ENTRY_ID)).rejects.toMatchObject({
                message: TIME_ENTRY_MESSAGES.SELF_REVIEW,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it.each(["OWNER", "HR", "MANAGER"] as const)(
            "never lets %s approve or reject their own non-manager entry",
            async (role) => {
                const { repository, hierarchy, service } = makeService();
                hierarchy.isManager.mockResolvedValue(true);
                repository.getById.mockResolvedValue(entry("PENDING", ACTOR_EMPLOYEE_ID));

                await expect(service.approve(actor(role), ENTRY_ID)).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: TIME_ENTRY_MESSAGES.SELF_REVIEW,
                });
                await expect(
                    service.reject(actor(role), ENTRY_ID, { rejectionReason: "x" }),
                ).rejects.toMatchObject({ message: TIME_ENTRY_MESSAGES.SELF_REVIEW });
                expect(repository.transition).not.toHaveBeenCalled();
            },
        );

        describe("a manager's own hours", () => {
            it("lets the manager approve their own entry", async () => {
                const { repository, service } = makeService();
                repository.getEmployeeRole.mockResolvedValue("MANAGER");
                repository.getById
                    .mockResolvedValueOnce(entry("PENDING", ACTOR_EMPLOYEE_ID))
                    .mockResolvedValueOnce(entry("APPROVED", ACTOR_EMPLOYEE_ID));

                await expect(service.approve(actor("MANAGER"), ENTRY_ID)).resolves.toMatchObject({
                    status: "APPROVED",
                });
                expect(repository.transition).toHaveBeenCalledWith(
                    COMPANY_ID,
                    ENTRY_ID,
                    "PENDING",
                    expect.objectContaining({
                        status: "APPROVED",
                        approvedById: ACTOR_EMPLOYEE_ID,
                    }),
                    tx,
                );
            });

            it("lets the manager's direct manager approve their entry", async () => {
                const { repository, hierarchy, service } = makeService();
                repository.getEmployeeRole.mockResolvedValue("MANAGER");
                hierarchy.isManager.mockResolvedValue(true);
                repository.getById
                    .mockResolvedValueOnce(entry("PENDING", EMPLOYEE_ID))
                    .mockResolvedValueOnce(entry("APPROVED", EMPLOYEE_ID));

                await expect(service.approve(actor("MANAGER"), ENTRY_ID)).resolves.toMatchObject({
                    status: "APPROVED",
                });
                expect(hierarchy.isManager).toHaveBeenCalledWith(
                    EMPLOYEE_ID,
                    ACTOR_EMPLOYEE_ID,
                    COMPANY_ID,
                );
            });

            it.each(["HR", "OWNER"] as const)(
                "does not let %s approve a manager's entry unless they manage that manager",
                async (role) => {
                    const { repository, hierarchy, service } = makeService();
                    repository.getEmployeeRole.mockResolvedValue("MANAGER");
                    hierarchy.isManager.mockResolvedValue(false);
                    repository.getById.mockResolvedValue(entry("PENDING", EMPLOYEE_ID));

                    await expect(service.approve(actor(role), ENTRY_ID)).rejects.toMatchObject({
                        status: HttpStatus.NOT_FOUND,
                    });
                    expect(repository.transition).not.toHaveBeenCalled();
                },
            );

            it("does not let another manager (not the direct one) approve it", async () => {
                const { repository, hierarchy, service } = makeService();
                repository.getEmployeeRole.mockResolvedValue("MANAGER");
                hierarchy.isManager.mockResolvedValue(false);
                repository.getById.mockResolvedValue(entry("PENDING", EMPLOYEE_ID));

                await expect(service.approve(actor("MANAGER"), ENTRY_ID)).rejects.toMatchObject({
                    status: HttpStatus.NOT_FOUND,
                });
            });
        });

        it("lets a MANAGER review only direct subordinates", async () => {
            const { repository, hierarchy, service } = makeService();
            repository.getById.mockResolvedValue(entry("PENDING"));

            await expect(service.approve(actor("MANAGER"), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(hierarchy.isManager).toHaveBeenCalledWith(
                EMPLOYEE_ID,
                ACTOR_EMPLOYEE_ID,
                COMPANY_ID,
            );
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("rejects a reviewer without an active account in the JWT company", async () => {
            const { repository, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(null);

            await expect(service.approve(actor(), ENTRY_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.transaction).not.toHaveBeenCalled();
        });

        it("returns 404 when reviewing an entry of another company", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(null);

            await expect(
                service.reject(actor(), ENTRY_ID, { rejectionReason: "x" }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        });
    });

    describe("list", () => {
        const query = {
            employeeId: EMPLOYEE_ID,
            from: day("2026-11-01"),
            to: day("2026-11-30"),
            page: 2,
            limit: 2,
        };

        it("paginates by work date and reports hasNext", async () => {
            const { repository, service } = makeService();
            repository.listByDate.mockResolvedValue([entry(), entry(), entry()]);

            const result = await service.list(actor(), query);

            expect(repository.listByDate).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                query.from,
                query.to,
                2,
                3,
            );
            expect(result).toMatchObject({ hasNext: true, page: 2, limit: 2 });
            expect(result.timeEntries).toHaveLength(2);
        });

        it("rejects a range whose start is after its end", async () => {
            const { repository, service } = makeService();

            await expect(
                service.list(actor(), { ...query, from: query.to, to: query.from }),
            ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
            expect(repository.listByDate).not.toHaveBeenCalled();
        });

        it("hides another employee's entries from a WORKER", async () => {
            const { service } = makeService();

            await expect(service.list(actor("WORKER"), query)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });
    });

    describe("closed payroll period", () => {
        it("refuses to create an entry in the period of a closed payroll", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            payrollEntries.isPeriodOpen.mockResolvedValue(false);

            await expect(service.create(actor(), createInput)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: TIME_ENTRY_MESSAGES.PAYROLL_CLOSED,
            });
            expect(payrollEntries.isPeriodOpen).toHaveBeenCalledWith(
                COMPANY_ID,
                new Date("2026-11-26T22:00:00.000Z"),
                tx,
            );
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("refuses to move a draft into or out of a closed period", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            payrollEntries.isPeriodOpen.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

            await expect(
                service.update(actor(), ENTRY_ID, { workDate: day("2026-12-01") }),
            ).rejects.toMatchObject({ message: TIME_ENTRY_MESSAGES.PAYROLL_CLOSED });
            expect(repository.update).not.toHaveBeenCalled();
        });

        it("refuses to submit an entry of a closed period", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getActorEmployeeId.mockResolvedValue(EMPLOYEE_ID);
            repository.getById.mockResolvedValue(entry());
            payrollEntries.isPeriodOpen.mockResolvedValue(false);

            await expect(service.submit(actor(), ENTRY_ID)).rejects.toMatchObject({
                message: TIME_ENTRY_MESSAGES.PAYROLL_CLOSED,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });
    });
});
