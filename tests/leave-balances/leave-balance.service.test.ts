import { Temporal } from "@js-temporal/polyfill";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { LEAVE_BALANCE_MESSAGES } from "../../src/modules/leave-balances/leave-balance.constants.js";
import { LeaveBalanceService } from "../../src/modules/leave-balances/leave-balance.service.js";

import type { Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "../../src/modules/employees/employee-personal-data.service.js";
import type { LeaveBalanceRepository } from "../../src/modules/leave-balances/leave-balance.repository.js";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const EMPLOYEE_ID = "22222222-2222-4222-8222-222222222222";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const updatedAt = new Date("2026-12-05T10:00:00.000Z");
const actor = { userId: "account-1", role: "WORKER" as const, companyId: COMPANY_ID };

const decimal = (value: number) => ({ toString: () => String(value) });
const day = (value: string) => Temporal.PlainDate.from(value);

type PolicyOverrides = Partial<{
    hasBalance: boolean;
    initialGrant: number;
    accrualAmount: number;
    accrualInterval: number | null;
    accrualUnit: "DAY" | "WEEK" | "MONTH" | "YEAR" | null;
}>;

function balanceRow(
    overrides: Partial<{
        accrualAnchor: string;
        accruedPeriods: number;
        grantedAt: Date | null;
        deletedAt: Date | null;
        balance: number;
        isActive: boolean;
        policy: PolicyOverrides | null;
    }> = {},
) {
    const policy = {
        hasBalance: true,
        initialGrant: 0,
        accrualAmount: 2,
        accrualInterval: 1,
        accrualUnit: "MONTH" as const,
        ...overrides.policy,
    };

    return {
        id: "balance-1",
        employeeId: EMPLOYEE_ID,
        timeTypeId: TYPE_ID,
        balance: decimal(overrides.balance ?? 0),
        accrualAnchor: new Date(`${overrides.accrualAnchor ?? "2026-10-05"}T00:00:00.000Z`),
        accruedPeriods: overrides.accruedPeriods ?? 0,
        grantedAt: overrides.grantedAt ?? null,
        updatedAt,
        employee: { deletedAt: overrides.deletedAt ?? null },
        timeType: {
            name: "Paid Time Off",
            codeName: "paid_time_off",
            isActive: overrides.isActive ?? true,
            leavePolicy:
                overrides.policy === null
                    ? null
                    : {
                          ...policy,
                          initialGrant: decimal(policy.initialGrant),
                          accrualAmount: decimal(policy.accrualAmount),
                          allowNegativeBalance: false,
                      },
        },
    };
}

function makeService(rows = [balanceRow()]) {
    const tx = { tx: true } as unknown as Prisma.TransactionClient;
    const repository = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        getCompanyIds: vi.fn(),
        getEmployee: vi.fn().mockResolvedValue({ id: EMPLOYEE_ID, companyId: COMPANY_ID }),
        createMissing: vi.fn(),
        getBalances: vi.fn().mockResolvedValue(rows),
        applyGrant: vi.fn().mockResolvedValue(true),
        applyAccrual: vi.fn().mockResolvedValue(true),
        rebase: vi.fn(),
        closePendingGrants: vi.fn(),
        hasAccruals: vi.fn().mockResolvedValue(false),
        getTransactions: vi.fn(),
        getUsableRequests: vi.fn().mockResolvedValue([]),
        applyUsage: vi.fn().mockResolvedValue(true),
    };
    const personalData = { mayAccess: vi.fn().mockResolvedValue(true) };
    const userAccounts = {
        getEmployeeByAccountId: vi
            .fn()
            .mockResolvedValue({ id: EMPLOYEE_ID, companyId: COMPANY_ID }),
    };
    const service = new LeaveBalanceService(
        repository as unknown as LeaveBalanceRepository,
        personalData as unknown as EmployeePersonalDataService,
        userAccounts as unknown as UserAccountService,
    );

    return { personalData, repository, service, tx, userAccounts };
}

describe("LeaveBalanceService", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    describe("settle", () => {
        it("creates missing balances before reading them", async () => {
            const { repository, service, tx } = makeService([]);

            await service.settle(COMPANY_ID, { employeeId: EMPLOYEE_ID }, tx, day("2026-12-05"));

            expect(repository.createMissing).toHaveBeenCalledWith(COMPANY_ID, tx, EMPLOYEE_ID);
            expect(repository.getBalances).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID },
                tx,
            );
        });

        it("applies a pending initial grant once, with its idempotency key", async () => {
            const { repository, service, tx } = makeService([
                balanceRow({
                    policy: {
                        initialGrant: 3,
                        accrualAmount: 0,
                        accrualInterval: null,
                        accrualUnit: null,
                    },
                }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-05"));

            expect(repository.applyGrant).toHaveBeenCalledWith(
                {
                    companyId: COMPANY_ID,
                    employeeId: EMPLOYEE_ID,
                    timeTypeId: TYPE_ID,
                    balanceId: "balance-1",
                },
                {
                    type: "ACCRUAL",
                    amount: "3.00",
                    description: "Initial grant",
                    idempotencyKey: `grant:${EMPLOYEE_ID}:${TYPE_ID}`,
                },
                tx,
            );
            expect(repository.applyAccrual).not.toHaveBeenCalled();
        });

        it.each([
            ["an applied grant", { grantedAt: updatedAt }],
            ["a dismissed employee", { deletedAt: updatedAt }],
        ])("skips the grant for %s", async (_name, overrides) => {
            const { repository, service, tx } = makeService([
                balanceRow({ ...overrides, policy: { initialGrant: 3 } }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-10-05"));

            expect(repository.applyGrant).not.toHaveBeenCalled();
        });

        it("accrues every period that ended since the last one, one row per period", async () => {
            const { repository, service, tx } = makeService([balanceRow({ accruedPeriods: 1 })]);

            await service.settle(COMPANY_ID, {}, tx, day("2027-01-10"));

            const [key, from, to, increment, rows] = repository.applyAccrual.mock.calls[0] ?? [];
            expect(key).toMatchObject({ balanceId: "balance-1", employeeId: EMPLOYEE_ID });
            expect([from, to, increment]).toEqual([1, 3, "4.00"]);
            expect(rows).toEqual([
                {
                    type: "ACCRUAL",
                    amount: "2.00",
                    description: "Accrual for the period ending 2026-12-05",
                    idempotencyKey: `accrual:${EMPLOYEE_ID}:${TYPE_ID}:2026-10-05:2`,
                },
                {
                    type: "ACCRUAL",
                    amount: "2.00",
                    description: "Accrual for the period ending 2027-01-05",
                    idempotencyKey: `accrual:${EMPLOYEE_ID}:${TYPE_ID}:2026-10-05:3`,
                },
            ]);
        });

        it("keeps decimal amounts exact", async () => {
            const { repository, service, tx } = makeService([
                balanceRow({ policy: { accrualAmount: 0.1 } }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-01-05").add({ years: 1 }));

            expect(repository.applyAccrual.mock.calls[0]?.[3]).toBe("0.30");
        });

        it("stops accruing at the dismissal day", async () => {
            const { repository, service, tx } = makeService([
                balanceRow({ deletedAt: new Date("2026-12-20T10:00:00.000Z") }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2027-03-01"));

            expect(repository.applyAccrual.mock.calls[0]?.slice(1, 4)).toEqual([0, 2, "4.00"]);
        });

        it.each([
            ["no policy", null],
            [
                "no balance",
                { hasBalance: false, accrualAmount: 0, accrualInterval: null, accrualUnit: null },
            ],
            ["no accrual", { accrualAmount: 0, accrualInterval: null, accrualUnit: null }],
        ])("does nothing for a type with %s", async (_name, policy) => {
            const { repository, service, tx } = makeService([balanceRow({ policy })]);

            await service.settle(COMPANY_ID, {}, tx, day("2027-06-01"));

            expect(repository.applyGrant).not.toHaveBeenCalled();
            expect(repository.applyAccrual).not.toHaveBeenCalled();
        });

        it("does nothing before a period has ended", async () => {
            const { repository, service, tx } = makeService([balanceRow({ accruedPeriods: 2 })]);

            await service.settle(COMPANY_ID, {}, tx, day("2027-01-04"));

            expect(repository.applyAccrual).not.toHaveBeenCalled();
        });

        it("turns a concurrent accrual into a 409", async () => {
            const { repository, service, tx } = makeService();
            repository.applyAccrual.mockResolvedValue(false);

            await expect(
                service.settle(COMPANY_ID, {}, tx, day("2026-12-05")),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
                message: LEAVE_BALANCE_MESSAGES.TRANSACTION_CONFLICT,
            });
        });
    });

    describe("leave usage", () => {
        function usableRequest(
            overrides: Partial<{
                usedThrough: string | null;
                usedDays: number;
                hasBalance: boolean;
                deletedAt: Date | null;
            }> = {},
        ) {
            return {
                id: "request-1",
                employeeId: EMPLOYEE_ID,
                timeTypeId: TYPE_ID,
                // Mon 2026-12-14 – Sun 2026-12-20.
                startDate: new Date("2026-12-14T00:00:00.000Z"),
                endDate: new Date("2026-12-20T00:00:00.000Z"),
                usedDays: overrides.usedDays ?? 0,
                usedThrough:
                    overrides.usedThrough == null
                        ? null
                        : new Date(`${overrides.usedThrough}T00:00:00.000Z`),
                balance: {
                    id: "balance-1",
                    employee: { deletedAt: overrides.deletedAt ?? null },
                    timeType: { leavePolicy: { hasBalance: overrides.hasBalance ?? true } },
                },
            };
        }

        it("reads approved requests that have started", async () => {
            const { repository, service, tx } = makeService([]);

            await service.settle(COMPANY_ID, { employeeId: EMPLOYEE_ID }, tx, day("2026-12-16"));

            expect(repository.getUsableRequests).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID },
                new Date("2026-12-16T00:00:00.000Z"),
                tx,
            );
        });

        it("uses each weekday that has come, once, with one USAGE row per day", async () => {
            const { repository, service, tx } = makeService([]);
            repository.getUsableRequests.mockResolvedValue([
                usableRequest({ usedThrough: "2026-12-14", usedDays: 1 }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-16"));

            const [key, request, data, rows] = repository.applyUsage.mock.calls[0] ?? [];
            expect(key).toMatchObject({ balanceId: "balance-1", employeeId: EMPLOYEE_ID });
            expect(request).toMatchObject({ id: "request-1" });
            expect(data).toEqual({
                usedThrough: new Date("2026-12-16T00:00:00.000Z"),
                usedDays: 3,
                completed: false,
            });
            expect(rows).toEqual([
                {
                    type: "USAGE",
                    amount: "-1.00",
                    description: "Leave on 2026-12-15",
                    idempotencyKey: "usage:request-1:2026-12-15",
                    leaveRequestId: "request-1",
                },
                {
                    type: "USAGE",
                    amount: "-1.00",
                    description: "Leave on 2026-12-16",
                    idempotencyKey: "usage:request-1:2026-12-16",
                    leaveRequestId: "request-1",
                },
            ]);
        });

        it("completes the request on its last day, weekends using nothing", async () => {
            const { repository, service, tx } = makeService([]);
            repository.getUsableRequests.mockResolvedValue([
                usableRequest({ usedThrough: "2026-12-18", usedDays: 5 }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-21"));

            expect(repository.applyUsage.mock.calls[0]?.slice(2, 4)).toEqual([
                { usedThrough: new Date("2026-12-20T00:00:00.000Z"), usedDays: 5, completed: true },
                [],
            ]);
        });

        it("records days without USAGE rows for a type without balance", async () => {
            const { repository, service, tx } = makeService([]);
            repository.getUsableRequests.mockResolvedValue([usableRequest({ hasBalance: false })]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-15"));

            expect(repository.applyUsage.mock.calls[0]?.slice(2, 4)).toEqual([
                {
                    usedThrough: new Date("2026-12-15T00:00:00.000Z"),
                    usedDays: 2,
                    completed: false,
                },
                [],
            ]);
        });

        it("stops at the dismissal day and completes the request", async () => {
            const { repository, service, tx } = makeService([]);
            repository.getUsableRequests.mockResolvedValue([
                usableRequest({ deletedAt: new Date("2026-12-15T12:00:00.000Z") }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-17"));

            expect(repository.applyUsage.mock.calls[0]?.[2]).toEqual({
                usedThrough: new Date("2026-12-15T00:00:00.000Z"),
                usedDays: 2,
                completed: true,
            });
        });

        it("turns a concurrent usage into a 409", async () => {
            const { repository, service, tx } = makeService([]);
            repository.getUsableRequests.mockResolvedValue([usableRequest()]);
            repository.applyUsage.mockResolvedValue(false);

            await expect(
                service.settle(COMPANY_ID, {}, tx, day("2026-12-14")),
            ).rejects.toMatchObject({
                status: HttpStatus.CONFLICT,
            });
        });
    });

    describe("policy change", () => {
        const policy = (
            overrides: Partial<{
                accrualInterval: number | null;
                accrualUnit: "WEEK" | "MONTH" | null;
                accrualAmount: number;
            }> = {},
        ) => ({
            hasBalance: true,
            accrualAmount: 2,
            accrualInterval: 1,
            accrualUnit: "MONTH" as const,
            ...overrides,
        });

        it("settles the type's balances under the old policy first", async () => {
            const { repository, service, tx } = makeService([]);

            await service.beforePolicyChange(COMPANY_ID, TYPE_ID, tx);

            expect(repository.getBalances).toHaveBeenCalledWith(
                COMPANY_ID,
                { timeTypeId: TYPE_ID },
                tx,
            );
        });

        it("restarts a new schedule from the last period the old one completed", async () => {
            const { repository, service, tx } = makeService([balanceRow({ accruedPeriods: 2 })]);

            await service.afterPolicyChange(
                COMPANY_ID,
                TYPE_ID,
                policy(),
                policy({ accrualUnit: "WEEK", accrualInterval: 2 }),
                tx,
            );

            expect(repository.rebase).toHaveBeenCalledWith(
                COMPANY_ID,
                "balance-1",
                new Date("2026-12-05T00:00:00.000Z"),
                tx,
            );
        });

        it("starts accrual from today when the old policy did not accrue", async () => {
            vi.useFakeTimers({ toFake: ["Date"] });
            vi.setSystemTime(new Date("2026-12-05T10:00:00.000Z"));
            const { repository, service, tx } = makeService([balanceRow()]);

            await service.afterPolicyChange(
                COMPANY_ID,
                TYPE_ID,
                policy({ accrualAmount: 0, accrualInterval: null, accrualUnit: null }),
                policy(),
                tx,
            );

            expect(repository.rebase.mock.calls[0]?.[2]).toEqual(
                new Date("2026-12-05T00:00:00.000Z"),
            );
        });

        it("keeps the anchor when only the amount changes", async () => {
            const { repository, service, tx } = makeService([]);

            await service.afterPolicyChange(
                COMPANY_ID,
                TYPE_ID,
                policy(),
                policy({ accrualAmount: 3 }),
                tx,
            );

            expect(repository.rebase).not.toHaveBeenCalled();
            expect(repository.createMissing).toHaveBeenCalled();
        });

        it("keeps a new or increased grant for balances opened from now on", async () => {
            const { repository, service, tx } = makeService([]);

            await service.afterPolicyChange(COMPANY_ID, TYPE_ID, policy(), policy(), tx);

            expect(repository.closePendingGrants).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
            // Closed before the settle that would otherwise grant existing balances.
            expect(repository.closePendingGrants.mock.invocationCallOrder[0]).toBeLessThan(
                repository.createMissing.mock.invocationCallOrder[0],
            );
        });
    });

    describe("switched-off type", () => {
        it("earns no periods while the type is off but keeps the grant", async () => {
            const { repository, service, tx } = makeService([
                balanceRow({ isActive: false, policy: { initialGrant: 3 } }),
            ]);

            await service.settle(COMPANY_ID, {}, tx, day("2026-12-10"));

            expect(repository.applyGrant).toHaveBeenCalled();
            expect(repository.applyAccrual).not.toHaveBeenCalled();
        });

        it("settles what was earned before switching off", async () => {
            const { repository, service, tx } = makeService([balanceRow()]);

            await service.beforeTypeDisabled(COMPANY_ID, TYPE_ID, tx);

            expect(repository.getBalances).toHaveBeenCalledWith(
                COMPANY_ID,
                { timeTypeId: TYPE_ID },
                tx,
            );
            expect(repository.applyAccrual).toHaveBeenCalled();
        });

        it("restarts accrual from today when switched back on", async () => {
            vi.useFakeTimers({ toFake: ["Date"] });
            vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));
            const { repository, service, tx } = makeService([balanceRow({ accruedPeriods: 1 })]);

            await service.afterTypeEnabled(COMPANY_ID, TYPE_ID, tx);

            expect(repository.rebase).toHaveBeenCalledWith(
                COMPANY_ID,
                "balance-1",
                new Date("2026-12-10T00:00:00.000Z"),
                tx,
            );
        });
    });

    describe("hire date change", () => {
        const hireDate = new Date("2026-09-01T00:00:00.000Z");

        it("moves the anchor of balances that never accrued and catches up", async () => {
            const { repository, service, tx } = makeService([balanceRow()]);

            await service.afterHireDateChange(COMPANY_ID, EMPLOYEE_ID, hireDate, tx);

            expect(repository.hasAccruals).toHaveBeenCalledWith(
                COMPANY_ID,
                EMPLOYEE_ID,
                TYPE_ID,
                tx,
            );
            expect(repository.rebase).toHaveBeenCalledWith(COMPANY_ID, "balance-1", hireDate, tx);
            expect(repository.getBalances).toHaveBeenLastCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID },
                tx,
            );
        });

        it("keeps the anchor once a period has accrued, under this or an earlier anchor", async () => {
            const accrued = makeService([balanceRow({ accruedPeriods: 1 })]);
            await accrued.service.afterHireDateChange(
                COMPANY_ID,
                EMPLOYEE_ID,
                hireDate,
                accrued.tx,
            );
            expect(accrued.repository.rebase).not.toHaveBeenCalled();

            const rebased = makeService([balanceRow()]);
            rebased.repository.hasAccruals.mockResolvedValue(true);
            await rebased.service.afterHireDateChange(
                COMPANY_ID,
                EMPLOYEE_ID,
                hireDate,
                rebased.tx,
            );
            expect(rebased.repository.rebase).not.toHaveBeenCalled();
        });
    });

    describe("reading", () => {
        it("returns the caller's own balances when no employee is given", async () => {
            vi.useFakeTimers({ toFake: ["Date"] });
            vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));
            const { personalData, repository, service } = makeService([
                balanceRow({ accruedPeriods: 2, balance: 4 }),
            ]);

            await expect(service.getBalances(actor)).resolves.toEqual([
                {
                    id: "balance-1",
                    employeeId: EMPLOYEE_ID,
                    timeTypeId: TYPE_ID,
                    name: "Paid Time Off",
                    codeName: "paid_time_off",
                    timeTypeIsActive: true,
                    hasBalance: true,
                    allowNegativeBalance: false,
                    balance: 4,
                    nextAccrualDate: "2027-01-05",
                    updatedAt,
                },
            ]);
            expect(personalData.mayAccess).not.toHaveBeenCalled();
            expect(repository.transaction).toHaveBeenCalledTimes(1);
        });

        it("hides an employee the caller may not see behind 404", async () => {
            const { personalData, repository, service } = makeService();
            personalData.mayAccess.mockResolvedValue(false);

            await expect(service.getBalances(actor, EMPLOYEE_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
            expect(repository.transaction).not.toHaveBeenCalled();
        });

        it("returns 404 for an employee of another company", async () => {
            const { repository, service } = makeService();
            repository.getEmployee.mockResolvedValue(null);

            await expect(service.getBalances(actor, EMPLOYEE_ID)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });

        it("returns 404 when the account has no employee", async () => {
            const { service, userAccounts } = makeService();
            userAccounts.getEmployeeByAccountId.mockResolvedValue(null);

            await expect(service.getBalances(actor)).rejects.toMatchObject({
                status: HttpStatus.NOT_FOUND,
            });
        });

        it("pages transactions newest first and reports a next page", async () => {
            const { repository, service } = makeService([]);
            const transaction = (id: string) => ({
                id,
                employeeId: EMPLOYEE_ID,
                timeTypeId: TYPE_ID,
                type: "ACCRUAL",
                amount: decimal(2),
                description: "Initial grant",
                createdAt: updatedAt,
                balance: { timeType: { name: "Paid Time Off", codeName: "paid_time_off" } },
            });
            repository.getTransactions.mockResolvedValue([transaction("t-1"), transaction("t-2")]);

            const result = await service.getTransactions(actor, {
                employeeId: EMPLOYEE_ID,
                timeTypeId: TYPE_ID,
                page: 2,
                limit: 1,
            });

            expect(repository.getTransactions).toHaveBeenCalledWith(
                COMPANY_ID,
                { employeeId: EMPLOYEE_ID, timeTypeId: TYPE_ID },
                { skip: 1, take: 2 },
            );
            expect(result).toEqual({
                transactions: [
                    {
                        id: "t-1",
                        employeeId: EMPLOYEE_ID,
                        timeTypeId: TYPE_ID,
                        type: "ACCRUAL",
                        amount: 2,
                        description: "Initial grant",
                        createdAt: updatedAt,
                        name: "Paid Time Off",
                        codeName: "paid_time_off",
                    },
                ],
                hasNext: true,
                page: 2,
                limit: 1,
            });
        });
    });

    it("processes every company in its own transaction", async () => {
        const { repository, service } = makeService([]);
        repository.getCompanyIds.mockResolvedValue(["company-1", "company-2"]);

        await expect(service.processAll()).resolves.toBe(2);

        expect(repository.transaction).toHaveBeenCalledTimes(2);
        expect(repository.createMissing.mock.calls.map((call) => call[0])).toEqual([
            "company-1",
            "company-2",
        ]);
    });
});
