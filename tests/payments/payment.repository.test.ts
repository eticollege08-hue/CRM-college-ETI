import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { PAYMENT_MESSAGES } from "../../src/modules/payments/payment.constants.js";
import { PaymentRepository } from "../../src/modules/payments/payment.repository.js";

import type { PrismaClient } from "@prisma/client";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const ID = "11111111-1111-4111-8111-111111111111";
const ENTRY_ID = "22222222-2222-4222-8222-222222222222";

function makeRepository() {
    const client = {
        employeePayrollEntry: { findFirst: vi.fn() },
        employeePayment: {
            aggregate: vi.fn().mockResolvedValue({ _sum: { amount: null } }),
            findMany: vi.fn().mockResolvedValue([]),
            groupBy: vi.fn().mockResolvedValue([]),
            create: vi.fn(),
            findFirst: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        employeePayroll: { updateMany: vi.fn() },
        userAccount: { findMany: vi.fn().mockResolvedValue([{ id: "account-1" }]) },
        $transaction: vi.fn(),
    };
    const repository = new PaymentRepository(client as unknown as PrismaClient);
    const tx = client as unknown as Prisma.TransactionClient;

    return { client, tx, repository };
}

describe("PaymentRepository", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("reads only payroll entries of an active payroll in the company", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.getActivePayrollEntry(COMPANY_ID, ENTRY_ID, tx);

        expect(client.employeePayrollEntry.findFirst).toHaveBeenCalledWith({
            where: { id: ENTRY_ID, companyId: COMPANY_ID },
            select: {
                id: true,
                employeeId: true,
                totalAmount: true,
                payroll: { select: { status: true } },
            },
        });
    });

    it("sums payments except rejected ones, 0 when there are none", async () => {
        const { client, tx, repository } = makeRepository();

        await expect(repository.sumOpenPayments(COMPANY_ID, ENTRY_ID, tx)).resolves.toEqual(
            new Prisma.Decimal(0),
        );
        expect(client.employeePayment.aggregate).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollEntryId: ENTRY_ID,
                status: { notIn: ["REJECTED", "CANCELLED"] },
            },
            _sum: { amount: true },
        });
    });

    it("creates payments as DRAFT in the caller's company", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.create(COMPANY_ID, { payrollEntryId: ENTRY_ID, amount: 10 }, tx);

        expect(client.employeePayment.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: {
                    payrollEntryId: ENTRY_ID,
                    amount: 10,
                    companyId: COMPANY_ID,
                    status: "DRAFT",
                },
            }),
        );
    });

    it("lists company payments with filters, newest first", async () => {
        const { client, repository } = makeRepository();

        await repository.list(
            COMPANY_ID,
            { payrollEntryId: ENTRY_ID, employeeId: "emp", status: "PAID" },
            25,
            26,
        );

        expect(client.employeePayment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    companyId: COMPANY_ID,
                    payrollEntryId: ENTRY_ID,
                    status: "PAID",
                    payrollEntry: { employeeId: "emp" },
                },
                orderBy: [{ createdAt: "desc" }, { id: "asc" }],
                skip: 25,
                take: 26,
            }),
        );
    });

    it("applies the viewer scope to the payment's employee", async () => {
        const { client, repository } = makeRepository();
        const employeeScope = { id: "me" };

        await repository.list(COMPANY_ID, { employeeScope }, 0, 26);

        expect(client.employeePayment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { companyId: COMPANY_ID, payrollEntry: { employee: employeeScope } },
            }),
        );
    });

    it("filters by payroll month and counts per status under the same filter", async () => {
        const { client, repository } = makeRepository();
        client.employeePayment.groupBy.mockResolvedValue([
            { status: "PENDING", _count: { _all: 2 } },
        ]);

        await repository.list(COMPANY_ID, { payrollId: "payroll-1" }, 0, 26);
        await expect(
            repository.countByStatus(COMPANY_ID, { payrollId: "payroll-1" }),
        ).resolves.toEqual([{ status: "PENDING", count: 2 }]);

        const where = { companyId: COMPANY_ID, payrollEntry: { payrollId: "payroll-1" } };
        expect(client.employeePayment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where }),
        );
        expect(client.employeePayment.groupBy).toHaveBeenCalledWith({
            by: ["status"],
            where,
            _count: { _all: true },
        });
    });

    it("finds active OWNER/HR accounts and the employee's direct managers as reviewers", async () => {
        const { client, tx, repository } = makeRepository();

        await expect(repository.getReviewerAccountIds(COMPANY_ID, "emp", tx)).resolves.toEqual([
            "account-1",
        ]);
        expect(client.userAccount.findMany).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                isActive: true,
                OR: [
                    { roleKey: { in: ["OWNER", "HR"] } },
                    {
                        roleKey: "MANAGER",
                        employee: { subordinates: { some: { subordinateId: "emp" } } },
                    },
                ],
            },
            select: { id: true },
        });
    });

    it("leaves out the edited payment when summing", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.sumOpenPayments(COMPANY_ID, ENTRY_ID, tx, ID);

        expect(client.employeePayment.aggregate).toHaveBeenCalledWith({
            where: {
                companyId: COMPANY_ID,
                payrollEntryId: ENTRY_ID,
                status: { notIn: ["REJECTED", "CANCELLED"] },
                id: { not: ID },
            },
            _sum: { amount: true },
        });
    });

    it("changes and deletes only DRAFT payments of the company", async () => {
        const { client, tx, repository } = makeRepository();

        await expect(repository.updateDraftAmount(COMPANY_ID, ID, 5, tx)).resolves.toBe(true);
        await expect(repository.deleteDraft(COMPANY_ID, ID, tx)).resolves.toBe(true);

        expect(client.employeePayment.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: "DRAFT" },
            data: { amount: 5 },
        });
        expect(client.employeePayment.deleteMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: "DRAFT" },
        });
    });

    it("transitions only from the expected status within the company", async () => {
        const { client, tx, repository } = makeRepository();
        client.employeePayment.updateMany.mockResolvedValueOnce({ count: 0 });

        await expect(
            repository.transition(COMPANY_ID, ID, "PENDING", { status: "APPROVED" }, tx),
        ).resolves.toBe(false);
        expect(client.employeePayment.updateMany).toHaveBeenCalledWith({
            where: { id: ID, companyId: COMPANY_ID, status: "PENDING" },
            data: { status: "APPROVED" },
        });
    });

    it("marks only a CLOSED active payroll of the company as PAID", async () => {
        const { client, tx, repository } = makeRepository();

        await repository.markPayrollPaid(COMPANY_ID, "payroll-1", tx);

        expect(client.employeePayroll.updateMany).toHaveBeenCalledWith({
            where: { id: "payroll-1", companyId: COMPANY_ID, status: "CLOSED" },
            data: { status: "PAID" },
        });
    });

    it("runs Serializable and retries P2034 up to three times", async () => {
        const { client, repository } = makeRepository();
        client.$transaction.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError("conflict", {
                code: "P2034",
                clientVersion: "5",
            }),
        );

        await expect(repository.transaction(async () => 1)).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: PAYMENT_MESSAGES.TRANSACTION_CONFLICT,
        });
        expect(client.$transaction).toHaveBeenCalledTimes(3);
        expect(client.$transaction.mock.calls[0][1]).toEqual({
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
    });
});
