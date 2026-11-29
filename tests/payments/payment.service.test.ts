import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYMENT_MESSAGES } from "../../src/modules/payments/payment.constants.js";
import { PaymentService } from "../../src/modules/payments/payment.service.js";

import type { PaymentStatus, Role } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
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
        payrollEntry: { employeeId: EMPLOYEE_ID, payrollId: PAYROLL_ID, currency: "UAH" as const },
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
        getActivePayrollEntry: vi.fn().mockResolvedValue({ id: ENTRY_ID, totalAmount: D(1000) }),
        sumOpenPayments: vi.fn().mockResolvedValue(D(0)),
        create: vi.fn().mockResolvedValue(payment()),
        list: vi.fn().mockResolvedValue([]),
        getById: vi.fn(),
        transition: vi.fn().mockResolvedValue(true),
    };
    const personalData = { mayAccess: vi.fn().mockResolvedValue(true) };
    const userAccounts = {
        getEmployeeByAccountId: vi
            .fn()
            .mockResolvedValue({ id: MANAGER_ID, companyId: COMPANY_ID }),
    };
    const service = new PaymentService(
        repository as unknown as PaymentRepository,
        personalData as unknown as EmployeePersonalDataService,
        userAccounts as unknown as UserAccountService,
    );

    return { repository, personalData, userAccounts, service };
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

            await expect(service.create(COMPANY_ID, input)).resolves.toEqual(serialized());
            expect(repository.getActivePayrollEntry).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx);
            expect(repository.sumOpenPayments).toHaveBeenCalledWith(COMPANY_ID, ENTRY_ID, tx);
            expect(repository.create).toHaveBeenCalledWith(COMPANY_ID, input, tx);
        });

        it("allows paying exactly the remaining total", async () => {
            const { repository, service } = makeService();
            repository.sumOpenPayments.mockResolvedValue(D("499.50"));

            await service.create(COMPANY_ID, input);

            expect(repository.create).toHaveBeenCalled();
        });

        it("rejects a payment that would exceed the entry total", async () => {
            const { repository, service } = makeService();
            repository.sumOpenPayments.mockResolvedValue(D("499.51"));

            await expect(service.create(COMPANY_ID, input)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: PAYMENT_MESSAGES.EXCEEDS_TOTAL,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });

        it("returns 404 for an entry of another company or an inactive payroll", async () => {
            const { repository, service } = makeService();
            repository.getActivePayrollEntry.mockResolvedValue(null);

            await expect(service.create(COMPANY_ID, input)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
                message: PAYMENT_MESSAGES.PAYROLL_ENTRY_NOT_FOUND,
            });
            expect(repository.create).not.toHaveBeenCalled();
        });
    });

    describe("status transitions", () => {
        it.each([
            ["submit", "DRAFT", { status: "PENDING" }],
            ["approve", "PENDING", { status: "APPROVED" }],
            ["reject", "PENDING", { status: "REJECTED" }],
            ["pay", "APPROVED", { status: "PAID", paidAt: NOW }],
        ] as const)("%s moves from %s", async (method, from, data) => {
            const { repository, service } = makeService();
            repository.getById
                .mockResolvedValueOnce(payment(from))
                .mockResolvedValueOnce(payment(data.status, "paidAt" in data ? NOW : null));

            const result = await service[method](COMPANY_ID, ID);

            expect(repository.transition).toHaveBeenCalledWith(COMPANY_ID, ID, from, data, tx);
            expect(result).toMatchObject({ status: data.status, amount: 500.5 });
        });

        it.each([
            ["submit", PAYMENT_MESSAGES.NOT_SUBMITTABLE],
            ["approve", PAYMENT_MESSAGES.NOT_REVIEWABLE],
            ["reject", PAYMENT_MESSAGES.NOT_REVIEWABLE],
            ["pay", PAYMENT_MESSAGES.NOT_PAYABLE],
        ] as const)("%s rejects a payment in another status with 409", async (method, message) => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(payment("PAID", NOW));
            repository.transition.mockResolvedValue(false);

            await expect(service[method](COMPANY_ID, ID)).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message,
            });
        });

        it("returns 404 for a payment of another company", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(null);

            await expect(service.approve(COMPANY_ID, ID)).rejects.toMatchObject({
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

        it.each(["OWNER", "HR"] as const)("lets %s see the whole company", async (role) => {
            const { repository, userAccounts, service } = makeService();

            await service.list(actor(role), query);

            expect(repository.list).toHaveBeenCalledWith(COMPANY_ID, { status: "PAID" }, 2, 3);
            expect(userAccounts.getEmployeeByAccountId).not.toHaveBeenCalled();
        });

        it("limits a MANAGER to direct subordinates", async () => {
            const { repository, userAccounts, service } = makeService();

            await service.list(actor("MANAGER"), query);

            expect(userAccounts.getEmployeeByAccountId).toHaveBeenCalledWith("user-1");
            expect(repository.list).toHaveBeenCalledWith(
                COMPANY_ID,
                { status: "PAID", managerEmployeeId: MANAGER_ID },
                2,
                3,
            );
        });

        it("rejects a MANAGER whose employee belongs to another company", async () => {
            const { repository, userAccounts, service } = makeService();
            userAccounts.getEmployeeByAccountId.mockResolvedValue({
                id: MANAGER_ID,
                companyId: "other",
            });

            await expect(service.list(actor("MANAGER"), query)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.list).not.toHaveBeenCalled();
        });

        it.each(["WORKER", "RECRUITER"] as const)("hides all payments from %s", async (role) => {
            const { repository, service } = makeService();

            await expect(service.list(actor(role), query)).rejects.toMatchObject({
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
});
