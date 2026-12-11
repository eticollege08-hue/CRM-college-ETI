import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { TIME_TYPE_MESSAGES } from "../../src/modules/time-types/time-type.constants.js";
import { TimeTypeService } from "../../src/modules/time-types/time-type.service.js";

import type { TimeTypeCategory } from "@prisma/client";
import type { LeaveBalanceService } from "../../src/modules/leave-balances/leave-balance.service.js";
import type { TimeTypeRepository } from "../../src/modules/time-types/time-type.repository.js";

vi.mock("#config/prisma.config.js", () => ({ default: {} }));

const COMPANY_ID = "company-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";
const createdAt = new Date("2026-11-26T10:00:00.000Z");
const updatedAt = new Date("2026-12-05T10:00:00.000Z");

function row(
    overrides: Partial<{
        type: TimeTypeCategory;
        name: string;
        isActive: boolean;
        defaultMultiplier: string | null;
    }> = {},
) {
    const defaultMultiplier =
        overrides.defaultMultiplier === undefined ? "1.00" : overrides.defaultMultiplier;

    return {
        id: TYPE_ID,
        type: overrides.type ?? "WORK",
        name: overrides.name ?? "Work",
        codeName: "work",
        isActive: overrides.isActive ?? true,
        createdAt,
        updatedAt,
        workPolicy:
            defaultMultiplier === null
                ? null
                : { defaultMultiplier: { toString: () => defaultMultiplier } },
        leavePolicy: null as null | Record<string, unknown>,
    };
}

function leaveRow(isActive = true) {
    return {
        ...row({ type: "LEAVE", name: "Paid Time Off", isActive, defaultMultiplier: null }),
        codeName: "paid_time_off",
        leavePolicy: {
            hasBalance: true,
            initialGrant: { toString: () => "0" },
            accrualAmount: { toString: () => "2" },
            accrualInterval: 1,
            accrualUnit: "MONTH",
            allowNegativeBalance: false,
            isPaid: true,
            payMultiplier: { toString: () => "1" },
            yearlyLimit: null,
        },
    };
}

function makeService() {
    const repository = {
        getList: vi.fn(),
        getById: vi.fn(),
        findByName: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
        updateLeavePolicy: vi.fn(),
    };
    const tx = { tx: true };
    const leaveBalances = {
        transaction: vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
            operation(tx),
        ),
        beforePolicyChange: vi.fn(),
        afterPolicyChange: vi.fn(),
        beforeTypeDisabled: vi.fn(),
        afterTypeEnabled: vi.fn(),
    };
    const service = new TimeTypeService(
        repository as unknown as TimeTypeRepository,
        leaveBalances as unknown as LeaveBalanceService,
    );

    return { repository, leaveBalances, service, tx };
}

describe("TimeTypeService", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("returns WORK and LEAVE types, with a default multiplier only for WORK", async () => {
        const { repository, service } = makeService();
        repository.getList.mockResolvedValue([
            row({ defaultMultiplier: "2.00" }),
            row({ type: "LEAVE", name: "Unpaid Leave", isActive: false, defaultMultiplier: null }),
        ]);

        await expect(service.getAll(COMPANY_ID)).resolves.toEqual([
            {
                id: TYPE_ID,
                type: "WORK",
                name: "Work",
                codeName: "work",
                isActive: true,
                defaultMultiplier: 2,
                leavePolicy: null,
                eventType: null,
                createdAt,
                updatedAt,
            },
            expect.objectContaining({
                type: "LEAVE",
                isActive: false,
                defaultMultiplier: null,
                // Not a mapped system code, so it shows as plain LEAVE.
                eventType: "LEAVE",
            }),
        ]);
        expect(repository.getList).toHaveBeenCalledWith(COMPANY_ID);
    });

    it("returns 404 for a type of another company", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(null);

        await expect(service.getById(COMPANY_ID, TYPE_ID)).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
            message: TIME_TYPE_MESSAGES.NOT_FOUND,
        });
        await expect(
            service.update(COMPANY_ID, TYPE_ID, { isActive: false }),
        ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("switches a type off in place, keeping it readable", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row({ isActive: false }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { isActive: false }),
        ).resolves.toMatchObject({ id: TYPE_ID, isActive: false });
        expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, { isActive: false });
    });

    it("settles a LEAVE type before switching it off, in one transaction", async () => {
        const { repository, leaveBalances, service, tx } = makeService();
        repository.getById.mockResolvedValue(leaveRow());
        repository.update.mockResolvedValue(leaveRow(false));

        await service.update(COMPANY_ID, TYPE_ID, { isActive: false });

        expect(leaveBalances.beforeTypeDisabled).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
        expect(repository.update).toHaveBeenCalledWith(
            COMPANY_ID,
            TYPE_ID,
            { isActive: false },
            tx,
        );
        expect(leaveBalances.beforeTypeDisabled.mock.invocationCallOrder[0]).toBeLessThan(
            repository.update.mock.invocationCallOrder[0],
        );
        expect(leaveBalances.afterTypeEnabled).not.toHaveBeenCalled();
    });

    it("restarts accrual after switching a LEAVE type back on", async () => {
        const { repository, leaveBalances, service, tx } = makeService();
        repository.getById.mockResolvedValue(leaveRow(false));
        repository.update.mockResolvedValue(leaveRow(true));

        await service.update(COMPANY_ID, TYPE_ID, { isActive: true });

        expect(leaveBalances.afterTypeEnabled).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
        expect(leaveBalances.beforeTypeDisabled).not.toHaveBeenCalled();
    });

    it("touches no balances when a LEAVE type keeps its state", async () => {
        const { repository, leaveBalances, service } = makeService();
        repository.getById.mockResolvedValue(leaveRow());
        repository.update.mockResolvedValue(leaveRow());

        await service.update(COMPANY_ID, TYPE_ID, { isActive: true, name: "PTO" });

        expect(leaveBalances.transaction).not.toHaveBeenCalled();
        expect(leaveBalances.afterTypeEnabled).not.toHaveBeenCalled();
    });

    it("renames a type when no other type of the company has the name", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.findByName.mockResolvedValue({ id: TYPE_ID });
        repository.update.mockResolvedValue(row({ name: "work" }));

        await service.update(COMPANY_ID, TYPE_ID, { name: "work" });

        expect(repository.update).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, { name: "work" });
    });

    it("returns 409 when another type of the company already has the name", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.findByName.mockResolvedValue({ id: "other" });

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { name: "Training" }),
        ).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
            message: TIME_TYPE_MESSAGES.NAME_TAKEN,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    it("changes the default multiplier of a WORK type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row());
        repository.update.mockResolvedValue(row({ defaultMultiplier: "1.50" }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { defaultMultiplier: 1.5 }),
        ).resolves.toMatchObject({ defaultMultiplier: 1.5 });
    });

    it("refuses a default multiplier for a LEAVE type", async () => {
        const { repository, service } = makeService();
        repository.getById.mockResolvedValue(row({ type: "LEAVE", defaultMultiplier: null }));

        await expect(
            service.update(COMPANY_ID, TYPE_ID, { defaultMultiplier: 1 }),
        ).rejects.toMatchObject({
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            message: TIME_TYPE_MESSAGES.NOT_WORK_TYPE,
        });
        expect(repository.update).not.toHaveBeenCalled();
    });

    describe("leave policy", () => {
        const decimal = (value: number) => ({ toString: () => String(value) });

        function leaveRow(
            policy: Partial<{
                hasBalance: boolean;
                initialGrant: number;
                accrualAmount: number;
                accrualInterval: number | null;
                accrualUnit: "DAY" | "WEEK" | "MONTH" | "YEAR" | null;
                allowNegativeBalance: boolean;
                isPaid: boolean;
                payMultiplier: number;
                yearlyLimit: number | null;
            }> = {},
        ) {
            const values = {
                hasBalance: true,
                initialGrant: 0,
                accrualAmount: 2,
                accrualInterval: 1,
                accrualUnit: "MONTH" as const,
                allowNegativeBalance: false,
                isPaid: true,
                payMultiplier: 1,
                yearlyLimit: null as number | null,
                ...policy,
            };

            return {
                ...row({ type: "LEAVE", name: "Paid Time Off", defaultMultiplier: null }),
                leavePolicy: {
                    ...values,
                    initialGrant: decimal(values.initialGrant),
                    accrualAmount: decimal(values.accrualAmount),
                    payMultiplier: decimal(values.payMultiplier),
                    yearlyLimit: values.yearlyLimit === null ? null : decimal(values.yearlyLimit),
                    updatedAt,
                },
            };
        }

        function stubbed(current = leaveRow()) {
            const made = makeService();
            made.repository.getById.mockResolvedValue(current);
            made.repository.updateLeavePolicy.mockResolvedValue(current);

            return made;
        }

        const savedPolicy = (repository: ReturnType<typeof makeService>["repository"]) =>
            repository.updateLeavePolicy.mock.calls[0]?.[2];

        it("returns the policy of a LEAVE type with numbers", async () => {
            const { service } = stubbed();

            await expect(service.getById(COMPANY_ID, TYPE_ID)).resolves.toMatchObject({
                defaultMultiplier: null,
                leavePolicy: {
                    hasBalance: true,
                    initialGrant: 0,
                    accrualAmount: 2,
                    accrualInterval: 1,
                    accrualUnit: "MONTH",
                    isPaid: true,
                    payMultiplier: 1,
                    updatedAt,
                },
            });
        });

        it("refuses a policy for a WORK type with 422", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(row());

            await expect(
                service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { hasBalance: false }),
            ).rejects.toMatchObject({
                status: HttpStatus.UNPROCESSABLE_ENTITY,
                message: TIME_TYPE_MESSAGES.NOT_LEAVE_TYPE,
            });
            expect(repository.updateLeavePolicy).not.toHaveBeenCalled();
        });

        it("returns 404 for a type of another company", async () => {
            const { repository, service } = makeService();
            repository.getById.mockResolvedValue(null);

            await expect(
                service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { isPaid: false }),
            ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        });

        it("stores the whole merged policy, keeping fields that were not sent", async () => {
            const { repository, service } = stubbed();

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, {
                accrualAmount: 1.5,
                accrualInterval: 14,
                accrualUnit: "DAY",
            });

            expect(repository.updateLeavePolicy).toHaveBeenCalledWith(
                COMPANY_ID,
                TYPE_ID,
                {
                    hasBalance: true,
                    initialGrant: 0,
                    accrualAmount: 1.5,
                    accrualInterval: 14,
                    accrualUnit: "DAY",
                    allowNegativeBalance: false,
                    isPaid: true,
                    payMultiplier: 1,
                    yearlyLimit: null,
                },
                { tx: true },
            );
        });

        it("settles balances under the old policy before the write and moves them after", async () => {
            const { leaveBalances, repository, service, tx } = stubbed();
            const order: string[] = [];
            leaveBalances.beforePolicyChange.mockImplementation(async () => {
                order.push("before");
            });
            repository.updateLeavePolicy.mockImplementation(async () => {
                order.push("write");
                return leaveRow();
            });
            leaveBalances.afterPolicyChange.mockImplementation(async () => {
                order.push("after");
            });

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { accrualUnit: "WEEK" });

            expect(order).toEqual(["before", "write", "after"]);
            expect(repository.getById).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
            expect(leaveBalances.beforePolicyChange).toHaveBeenCalledWith(COMPANY_ID, TYPE_ID, tx);
            expect(leaveBalances.afterPolicyChange.mock.calls[0]?.slice(2)).toEqual([
                expect.objectContaining({ accrualUnit: "MONTH" }),
                expect.objectContaining({ accrualUnit: "WEEK" }),
                tx,
            ]);
        });

        it("switching the balance off clears grant, accrual and overdraft", async () => {
            const { repository, service } = stubbed(
                leaveRow({ initialGrant: 3, allowNegativeBalance: true }),
            );

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { hasBalance: false });

            expect(savedPolicy(repository)).toMatchObject({
                hasBalance: false,
                initialGrant: 0,
                accrualAmount: 0,
                accrualInterval: null,
                accrualUnit: null,
                allowNegativeBalance: false,
            });
        });

        it("a zero accrual drops its interval", async () => {
            const { repository, service } = stubbed();

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { accrualAmount: 0 });

            expect(savedPolicy(repository)).toMatchObject({
                accrualAmount: 0,
                accrualInterval: null,
                accrualUnit: null,
            });
        });

        it("making leave unpaid zeroes its multiplier", async () => {
            const { repository, service } = stubbed();

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { isPaid: false });

            expect(savedPolicy(repository)).toMatchObject({ isPaid: false, payMultiplier: 0 });
        });

        // A type without a balance: no grant, accrual or overdraft, unpaid.
        const unpaidRow = (yearlyLimit: number | null = null) =>
            leaveRow({
                hasBalance: false,
                accrualAmount: 0,
                accrualInterval: null,
                accrualUnit: null,
                isPaid: false,
                payMultiplier: 0,
                yearlyLimit,
            });

        it("sets a yearly limit on a type without a balance", async () => {
            const { repository, service } = stubbed(unpaidRow());

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { yearlyLimit: 15 });

            expect(savedPolicy(repository)).toMatchObject({ hasBalance: false, yearlyLimit: 15 });
        });

        it("keeps the yearly limit when other fields change and removes it with null", async () => {
            const kept = stubbed(unpaidRow(15));
            await kept.service.updateLeavePolicy(COMPANY_ID, TYPE_ID, {
                isPaid: true,
                payMultiplier: 1,
            });
            expect(savedPolicy(kept.repository)).toMatchObject({ yearlyLimit: 15 });

            const removed = stubbed(unpaidRow(15));
            await removed.service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { yearlyLimit: null });
            expect(savedPolicy(removed.repository)).toMatchObject({ yearlyLimit: null });
        });

        it("switching a balance on drops the yearly limit", async () => {
            const { repository, service } = stubbed(unpaidRow(15));

            await service.updateLeavePolicy(COMPANY_ID, TYPE_ID, { hasBalance: true });

            expect(savedPolicy(repository)).toMatchObject({ hasBalance: true, yearlyLimit: null });
        });

        it.each([
            [
                "a yearly limit on a type with a balance",
                { yearlyLimit: 10 },
                TIME_TYPE_MESSAGES.YEARLY_LIMIT_WITH_BALANCE,
            ],
            [
                "a grant without a balance",
                { hasBalance: false, initialGrant: 2 },
                TIME_TYPE_MESSAGES.BALANCE_REQUIRED,
            ],
            [
                "an accrual without a unit",
                { accrualUnit: null },
                TIME_TYPE_MESSAGES.ACCRUAL_INCOMPLETE,
            ],
            [
                "an interval without an accrual",
                { accrualAmount: 0, accrualInterval: 2, accrualUnit: "WEEK" as const },
                TIME_TYPE_MESSAGES.ACCRUAL_INCOMPLETE,
            ],
            [
                "paid leave with a zero multiplier",
                { payMultiplier: 0 },
                TIME_TYPE_MESSAGES.PAY_MULTIPLIER_MISMATCH,
            ],
            [
                "unpaid leave with a multiplier",
                { isPaid: false, payMultiplier: 1 },
                TIME_TYPE_MESSAGES.PAY_MULTIPLIER_MISMATCH,
            ],
        ])("rejects %s with 422", async (_case, data, message) => {
            const { repository, service } = stubbed();

            await expect(
                service.updateLeavePolicy(COMPANY_ID, TYPE_ID, data),
            ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY, message });
            expect(repository.updateLeavePolicy).not.toHaveBeenCalled();
        });
    });
});
