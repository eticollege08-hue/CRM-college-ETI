import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYMENT_MESSAGES } from "../../src/modules/payments/payment.constants.js";
import { PaymentService } from "../../src/modules/payments/payment.service.js";

import type { PaymentStatus, Role } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import type { PayrollEntryService } from "../../src/modules/payroll-entries/payroll-entry.service.js";
import type { PaymentRepository } from "../../src/modules/payments/payment.repository.js";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const D = (value: number | string) => new Prisma.Decimal(value);
const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const ENTRY_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-11-28T12:00:00.000Z");
const tx = {} as Prisma.TransactionClient;

const EMPLOYEE_ID = "33333333-3333-4333-8333-333333333333";
const PAYROLL_ID = "44444444-4444-4444-8444-444444444444";
const MANAGER_ID = "55555555-5555-4555-8555-555555555555";

function payment(status: PaymentStatus = "DRAFT", paidAt: Date | null = null) {
    return {
        id: ID,
        payrollEntryId: ENTRY_ID,
        amount: D("500.50"),
        status,
        paidAt,
        createdAt: NOW,
        payrollEntry: {
            employeeId: EMPLOYEE_ID,
            payrollId: PAYROLL_ID,
            currency: "UAH" as const,
            totalAmount: D(1000),
            employee: { fullName: "Olena Worker", position: "Engineer" },
            payroll: {
                periodStart: new Date("2026-10-01T00:00:00.000Z"),
                status: "CLOSED" as const,
            },
        },
    };
}

function serialized(status: PaymentStatus = "DRAFT", paidAt: Date | null = null) {
    return {
        id: ID,
        payrollEntryId: ENTRY_ID,
        amount: 500.5,
        status,
        paidAt,
        createdAt: NOW,
        employeeId: EMPLOYEE_ID,
        payrollId: PAYROLL_ID,
        currency: "UAH",
        entryTotalAmount: 1000,
        employeeName: "Olena Worker",
        employeePosition: "Engineer",
        periodStart: "2026-10-01",
        payrollStatus: "CLOSED",
    };
}

function actor(role: Role = "OWNER") {
    return { userId: "user-1", role, companyId: COMPANY_ID };
}

function makeService() {
    const repository = {
        transaction: vi.fn((operation: (client: Prisma.TransactionClient) => unknown) =>
            operation(tx),
        ),
        getActivePayrollEntry: vi.fn().mockResolvedValue({
            id: ENTRY_ID,
            employeeId: EMPLOYEE_ID,
            totalAmount: D(1000),
            payroll: { status: "CLOSED" },
        }),
        sumOpenPayments: vi.fn().mockResolvedValue(D(0)),
        create: vi.fn().mockResolvedValue(payment()),
        list: vi.fn().mockResolvedValue([]),
        getById: vi.fn(),
        transition: vi.fn().mockResolvedValue(true),
        updateDraftAmount: vi.fn().mockResolvedValue(true),
        deleteDraft: vi.fn().mockResolvedValue(true),
        markPayrollPaid: vi.fn(),
        countByStatus: vi.fn().mockResolvedValue([]),
        getReviewerAccountIds: vi.fn().mockResolvedValue(["user-1", "reviewer-2"]),
        getEmployeeAccountIds: vi.fn().mockResolvedValue(["employee-account"]),
    };
    const personalData = {
        mayAccess: vi.fn().mockResolvedValue(true),
        getSalaryViewScope: vi.fn().mockResolvedValue({ all: true }),
    };
    const payrollEntries = { isFullyPaid: vi.fn().mockResolvedValue(false) };
    const userAccounts = {
        getEmployeeByAccountId: vi
            .fn()
            .mockResolvedValue({ id: MANAGER_ID, companyId: COMPANY_ID }),
    };
    const notifications = { notify: vi.fn().mockResolvedValue({}) };
    const service = new PaymentService(
        repository as unknown as PaymentRepository,
        personalData as unknown as EmployeePersonalDataService,
        payrollEntries as unknown as PayrollEntryService,
        userAccounts as unknown as UserAccountService,
        notifications as unknown as NotificationsService,
    );

    return { repository, personalData, payrollEntries, userAccounts, notifications, service };
}

describe("PaymentService", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    describe("create", () => {
        const input = { payrollEntryId: ENTRY_ID, amount: 500.5 };

        it("creates a DRAFT payment for an active payroll entry of the company", async () => {
            const { repository, service } = makeService();

            await expect(service.create(actor(), input)).resolves.toEqual(serialized());
            expect(repository.getActivePayrollEntry).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx);
            expect(repository.sumOpenPayments).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx);
            expect(repository.create).toHaveBeenCalledWith(COMPANY_ID, input, tx);
        });

        it.each(["OPEN", "PAID"] as const)(
            "rejects a payment while the payroll is %s",
            async (status) => {
                const { repository, service } = makeService();
                repository.getActivePayrollEntry.mockResolvedValue({
                    id: ENTRY_ID,
                    employeeId: EMPLOYEE_ID,
                    totalAmount: D(1000),
                    payroll: { status },
                });

                await expect(service.create(actor(), input)).rejects.toMatchObject({
                    status: HttpStatus.CONFLICT,
                    message: PAYMENT_MESSAGES.PAYROLL_NOT_CLOSED,
                });
                expect(repository.create).not.toHaveBeenCalled();
            },
        );

        it("allows paying exactly the remaining total", async () => {
            const { repository, service } = makeService();
            repository.sumOpenPayments.mockResolvedValue(D("499.50"));

            await service.create(actor(), input);

            expect(repository.create).toHaveBeenCalled();
        });

        it("rejects a payment that would exceed the entry total", async () => {
            const { repository, service } = makeService();
            repository.sumOpenPayments.mockResolvedValue(D("499.51"));

            await expect(service.create(actor(), input)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYMENT_MESSAGES.EXCEEDS_TOTAL,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("returns 404 for an entry of another company or an inactive payroll", async () => {
            const { repository, service } = makeService();
            repository.getActivePayrollEntry.mockResolvedValue(null);

            await expect(service.create(actor(), input)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYMENT_MESSAGES.PAYROLL_ENTRY_NOT_FOUND,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });
    });

    describe("payroll becomes PAID by itself", () => {
        it("marks the payroll PAID when this payment settles the last open amount", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("APPROVED"))
                .mockResolvedValueOnce(payment("PAID", NOW));
            payrollEntries.isFullyPaid.mockResolvedValue(true);

            await service.pay(actor(), ID);

            expect(payrollEntries.isFullyPaid).toHaveBeenCalledWith(COMPANY_ID, PAYROLL_ID, tx);
            expect(repository.markPayrollPaid).toHaveBeenCalledWith(COMPANY_ID, PAYROLL_ID, tx);
        });

        it("leaves the payroll CLOSED while something is still unpaid", async () => {
            const { repository, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("APPROVED"))
                .mockResolvedValueOnce(payment("PAID", NOW));

            await service.pay(actor(), ID);

            expect(repository.markPayrollPaid).not.toHaveBeenCalled();
        });

        it("does not check the payroll on other transitions", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("APPROVED"));

            await service.approve(actor(), ID);

            expect(payrollEntries.isFullyPaid).not.toHaveBeenCalled();
        });
    });

    describe("draft correction", () => {
        it("changes a draft amount, checking the other payments against the total", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment());
            repository.sumOpenPayments.mockResolvedValue(D(400));

            await service.updateDraft(actor(), ID, { amount: 600 });

            expect(repository.sumOpenPayments).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx, ID);
            expect(repository.updateDraftAmount).toHaveBeenCalledWith(COMPANY_ID, ID, 600, tx);
        });

        it("rejects a corrected amount that would exceed the total", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment());
            repository.sumOpenPayments.mockResolvedValue(D(400));

            await expect(
                service.updateDraft(actor(), ID, { amount: 600.01 }),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYMENT_MESSAGES.EXCEEDS_TOTAL,
            });
            expect(repository.updateDraftAmount).not.toHaveBeenCalled();
        });

        it.each(["PENDING", "APPROVED", "PAID", "REJECTED"] as const)(
            "refuses to edit a %s payment",
            async (status) => {
                const { repository, service } = makeService();
                repository.getById.mockResolvedValue(payment(status));

                await expect(service.updateDraft(actor(), ID, { amount: 1 })).rejects.toMatchObject(
                    {
                        status: HttpStatus.CONFLICT,
                        message: PAYMENT_MESSAGES.NOT_EDITABLE,
                    },
                );
            },
        );

        it("refuses to edit a draft once its payroll is no longer CLOSED", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment());
            repository.getActivePayrollEntry.mockResolvedValue({
                id: ENTRY_ID,
                employeeId: EMPLOYEE_ID,
                totalAmount: D(1000),
                payroll: { status: "PAID" },
            });

            await expect(service.updateDraft(actor(), ID, { amount: 1 })).rejects.toMatchObject({
                message: PAYMENT_MESSAGES.PAYROLL_NOT_CLOSED,
            });
        });

        it("deletes a draft and returns 404 for a foreign payment", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValueOnce(payment()).mockResolvedValueOnce(null);

            await service.deleteDraft(actor(), ID);
            await expect(service.deleteDraft(actor(), ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.deleteDraft).toHaveBeenCalledTimes(1);
            expect(repository.deleteDraft).toHaveBeenCalledWith(COMPANY_ID, ID, tx);
        });

        it("refuses to delete a payment that is no longer a draft", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment("PENDING"));
            repository.deleteDraft.mockResolvedValue(false);

            await expect(service.deleteDraft(actor(), ID)).rejects.toMatchObject({
                message: PAYMENT_MESSAGES.NOT_EDITABLE,
            });
        });
    });

    describe("status transitions", () => {
        it.each([
            ["submit", "DRAFT", { status: "PENDING" }],
            ["approve", "PENDING", { status: "APPROVED" }],
            ["pay", "APPROVED", { status: "PAID", paidAt: NOW }],
        ] as const)("%s moves from %s", async (method, from, data) => {
            const { repository, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment(from))
                .mockResolvedValueOnce(payment(data.status, "paidAt" in data ? NOW : null));

            const result = await service[method](actor(), ID);

            expect(repository.transition).toHaveBeenCalledWith(COMPANY_ID, ID, from, data, tx);
            expect(result).toMatchObject({ status: data.status, amount: 500.5 });
        });

        it.each([
            ["submit", PAYMENT_MESSAGES.NOT_SUBMITTABLE],
            ["approve", PAYMENT_MESSAGES.NOT_REVIEWABLE],
            ["pay", PAYMENT_MESSAGES.NOT_PAYABLE],
        ] as const)("%s rejects a payment in another status with 409", async (method, message) => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment("PAID", NOW));
            repository.transition.mockResolvedValue(false);

            await expect(service[method](actor(), ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message,
            });
        });

        it("returns 404 for a payment of another company", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(null);

            await expect(service.approve(actor(), ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });
    });

    describe("cancel", () => {
        it("cancels an APPROVED payment with the reason, who and when", async () => {
            const { repository, payrollEntries, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("APPROVED"))
                .mockResolvedValueOnce(payment("CANCELLED"));

            const result = await service.cancel(actor("HR"), ID, { cancelReason: "Wrong account" });

            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ID,
                "APPROVED",
                {
                    status: "CANCELLED",
                    cancelReason: "Wrong account",
                    cancelledById: MANAGER_ID,
                    cancelledAt: NOW,
                },
                tx,
            );
            expect(result).toMatchObject({ status: "CANCELLED" });
            expect(payrollEntries.isFullyPaid).not.toHaveBeenCalled();
        });

        it("refuses any other status with 409, also when pay wins the race", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment("PAID", NOW));
            repository.transition.mockResolvedValue(false);

            await expect(
                service.cancel(actor(), ID, { cancelReason: "Too late" }),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYMENT_MESSAGES.NOT_CANCELLABLE,
            });
        });

        it("returns 404 for a foreign payment or an actor without an employee in the company", async () => {
            const { repository, userAccounts, service } = makeService();
            repository.getById.mockResolvedValue(null);
            await expect(service.cancel(actor(), ID, { cancelReason: "x" })).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });

            userAccounts.getEmployeeByAccountId.mockResolvedValueOnce(null);
            await expect(service.cancel(actor(), ID, { cancelReason: "x" })).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });
    });

    describe("getById", () => {
        it("returns the payment when the salary rule allows viewing the employee", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(payment("PAID", NOW));

            await expect(service.getById(actor("MANAGER"), ID)).resolves.toEqual(
                serialized("PAID", NOW),
            );
            expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, ID);
            expect(personalData.mayAccess).toHaveBeenCalledWith(
                actor("MANAGER"),
                { id: EMPLOYEE_ID, companyId: COMPANY_ID },
                "salary",
                "view",
            );
        });

        it("hides the payment when the salary rule denies it (self, non-subordinate, worker)", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(payment());
            personalData.mayAccess.mockResolvedValue(false);

            await expect(service.getById(actor("WORKER"), ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYMENT_MESSAGES.NOT_FOUND,
            });
        });

        it("returns 404 for a payment of another company", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(null);

            await expect(service.getById(actor(), ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(personalData.mayAccess).not.toHaveBeenCalled();
        });
    });

    describe("list", () => {
        const query = { page: 2, limit: 2, status: "PAID" as const };

        it("adds no employee filter for company-wide access", async () => {
            const { repository, personalData, service } = makeService();

            await service.list(actor("HR"), query);

            expect(personalData.getSalaryViewScope).toHaveBeenCalledWith(actor("HR"));
            expect(repository.list).toHaveBeenCalledWith(
                COMPANY_ID,
                { status: "PAID", employeeScope: {} },
                2,
                3,
            );
        });

        it("limits a MANAGER to themselves and direct subordinates", async () => {
            const { repository, personalData, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue({
                all: false,
                employeeId: MANAGER_ID,
                includeSubordinates: true,
            });

            await service.list(actor("MANAGER"), query);

            expect(repository.list).toHaveBeenCalledWith(
                COMPANY_ID,
                {
                    status: "PAID",
                    employeeScope: {
                        OR: [
                            { id: MANAGER_ID },
                            { managers: { some: { employeeId: MANAGER_ID } } },
                        ],
                    },
                },
                2,
                3,
            );
        });

        it("shows a WORKER only their own payments", async () => {
            const { repository, personalData, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue({
                all: false,
                employeeId: EMPLOYEE_ID,
                includeSubordinates: false,
            });

            await service.list(actor("WORKER"), query);

            expect(repository.list).toHaveBeenCalledWith(
                COMPANY_ID,
                { status: "PAID", employeeScope: { id: EMPLOYEE_ID } },
                2,
                3,
            );
        });

        it("responds 404 without an employee in the JWT company", async () => {
            const { repository, personalData, service } = makeService();
            personalData.getSalaryViewScope.mockResolvedValue(null);

            await expect(service.list(actor("WORKER"), query)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.list).not.toHaveBeenCalled();
        });

        it("paginates and reports hasNext", async () => {
            const { repository, service } = makeService();
            repository.list.mockResolvedValue([payment(), payment(), payment()]);

            const result = await service.list(actor(), query);

            expect(result).toMatchObject({ hasNext: true, page: 2, limit: 2 });
            expect(result.payments).toEqual([serialized(), serialized()]);
        });
    });
    describe("reject", () => {
        it("rejects a PENDING payment with the reason, who and when", async () => {
            const { repository, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("REJECTED"));

            const result = await service.reject(actor("HR"), ID, { rejectReason: "Wrong amount" });

            expect(repository.transition).toHaveBeenCalledWith(
                COMPANY_ID,
                ID,
                "PENDING",
                {
                    status: "REJECTED",
                    rejectReason: "Wrong amount",
                    rejectedById: MANAGER_ID,
                    rejectedAt: NOW,
                },
                tx,
            );
            expect(result).toMatchObject({ status: "REJECTED" });
        });

        it("refuses any other status with 409", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment("APPROVED"));
            repository.transition.mockResolvedValue(false);

            await expect(service.reject(actor(), ID, { rejectReason: "x" })).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYMENT_MESSAGES.NOT_REVIEWABLE,
            });
        });
    });

    describe("who may manage a payment", () => {
        it("checks the salary edit rule for the payment's employee", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("APPROVED"));

            await service.approve(actor("MANAGER"), ID);

            expect(personalData.mayAccess).toHaveBeenCalledWith(
                actor("MANAGER"),
                { id: EMPLOYEE_ID, companyId: COMPANY_ID },
                "salary",
                "edit",
            );
        });

        it("hides payments of employees the actor may not manage (own, not a subordinate)", async () => {
            const { repository, personalData, service } = makeService();
            repository.getById.mockResolvedValue(payment("PENDING"));
            personalData.mayAccess.mockResolvedValue(false);

            await expect(service.approve(actor("MANAGER"), ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYMENT_MESSAGES.NOT_FOUND,
            });
            expect(repository.transition).not.toHaveBeenCalled();
        });

        it("refuses to create a payment for an entry the actor may not manage", async () => {
            const { repository, personalData, service } = makeService();
            personalData.mayAccess.mockResolvedValue(false);

            await expect(
                service.create(actor("MANAGER"), { payrollEntryId: ENTRY_ID, amount: 10 }),
            ).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYMENT_MESSAGES.PAYROLL_ENTRY_NOT_FOUND,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });
    });

    describe("notifications", () => {
        it("tells the other reviewers about a submitted payment", async () => {
            const { repository, notifications, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("DRAFT"))
                .mockResolvedValueOnce(payment("PENDING"));

            await service.submit(actor(), ID);

            expect(repository.getReviewerAccountIds).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                tx,
            );
            expect(notifications.notify).toHaveBeenCalledWith(
                expect.objectContaining({
                    companyId: COMPANY_ID,
                    type: "payment.submitted",
                    recipientAccountIds: ["reviewer-2"],
                    payload: { paymentId: ID },
                    targetPath: "/payments",
                    body: "A payment of UAH 500.50 to Olena Worker was submitted for approval.",
                }),
                tx,
            );
        });

        it("sends the reject reason to the other reviewers", async () => {
            const { repository, notifications, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("REJECTED"));

            await service.reject(actor(), ID, { rejectReason: "Wrong amount" });

            expect(notifications.notify).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "payment.rejected",
                    recipientAccountIds: ["reviewer-2"],
                    body: expect.stringContaining("Wrong amount"),
                }),
                tx,
            );
        });

        it("tells the employee their payment was paid", async () => {
            const { repository, notifications, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment("APPROVED"))
                .mockResolvedValueOnce(payment("PAID", NOW));

            await service.pay(actor(), ID);

            expect(repository.getEmployeeAccountIds).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                tx,
            );
            expect(notifications.notify).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "payment.paid",
                    recipientAccountIds: ["employee-account"],
                    targetPath: "/salary",
                    body: "A payment of UAH 500.50 for October 2026 was marked as paid.",
                }),
                tx,
            );
        });

        it("notifies nobody when the actor is the only recipient, or on approve", async () => {
            const { repository, notifications, service } = makeService();
            repository.getReviewerAccountIds.mockResolvedValue(["user-1"]);
            repository.getById
                .mockResolvedValueOnce(payment("DRAFT"))
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("PENDING"))
                .mockResolvedValueOnce(payment("APPROVED"));

            await service.submit(actor(), ID);
            await service.approve(actor(), ID);

            expect(notifications.notify).not.toHaveBeenCalled();
        });
    });

    describe("countByStatus", () => {
        it("counts per status within the salary view scope", async () => {
            const { repository, service } = makeService();
            repository.countByStatus.mockResolvedValue([
                { status: "PENDING", count: 3 },
                { status: "PAID", count: 7 },
            ]);

            await expect(
                service.countByStatus(actor("HR"), { payrollId: PAYROLL_ID }),
            ).resolves.toEqual({ PENDING: 3, PAID: 7 });
            expect(repository.countByStatus).toHaveBeenCalledWith(COMPANY_ID, {
                payrollId: PAYROLL_ID,
                employeeScope: {},
            });
        });
    });
});
