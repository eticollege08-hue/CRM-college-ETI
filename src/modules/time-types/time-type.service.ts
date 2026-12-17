import { HttpStatus } from "#constants/http-status.constants.js";
import { leaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import { ApiError } from "#utils/error.util.js";

import { leaveEventType, TIME_TYPE_MESSAGES } from "./time-type.constants.js";
import { timeTypeRepository } from "./time-type.repository.js";

import type { LeaveAccrualUnit, Prisma, TimeTypeCategory } from "@prisma/client";
import type { LeaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import type { TimeTypeRepository } from "./time-type.repository.js";
import type { LeavePolicyUpdateInput, TimeTypeUpdateInput } from "./time-type.types.js";

type DecimalLike = { toString(): string };

type LeavePolicyRow = {
    hasBalance: boolean;
    initialGrant: DecimalLike;
    accrualAmount: DecimalLike;
    accrualInterval: number | null;
    accrualUnit: LeaveAccrualUnit | null;
    allowNegativeBalance: boolean;
    isPaid: boolean;
    payMultiplier: DecimalLike;
    yearlyLimit: DecimalLike | null;
    updatedAt: Date;
};

type LeavePolicyValues = Omit<
    LeavePolicyRow,
    "initialGrant" | "accrualAmount" | "payMultiplier" | "yearlyLimit" | "updatedAt"
> & {
    initialGrant: number;
    accrualAmount: number;
    payMultiplier: number;
    yearlyLimit: number | null;
};

const toNumber = (value: DecimalLike) => Number(value.toString());

function toLeavePolicyValues(row: LeavePolicyRow): LeavePolicyValues {
    return {
        hasBalance: row.hasBalance,
        initialGrant: toNumber(row.initialGrant),
        accrualAmount: toNumber(row.accrualAmount),
        accrualInterval: row.accrualInterval,
        accrualUnit: row.accrualUnit,
        allowNegativeBalance: row.allowNegativeBalance,
        isPaid: row.isPaid,
        payMultiplier: toNumber(row.payMultiplier),
        yearlyLimit: row.yearlyLimit === null ? null : toNumber(row.yearlyLimit),
    };
}

function serializeLeavePolicy(row: LeavePolicyRow) {
    return { ...toLeavePolicyValues(row), updatedAt: row.updatedAt };
}

// Fields the request leaves out follow a switched-off balance, accrual or pay, so turning one
// off takes a single field; values sent explicitly are kept and checked as they are.
function mergeLeavePolicy(current: LeavePolicyValues, data: LeavePolicyUpdateInput) {
    const merged: LeavePolicyValues = { ...current };
    for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) Object.assign(merged, { [key]: value });
    }

    if (data.hasBalance === false) {
        merged.initialGrant = data.initialGrant ?? 0;
        merged.accrualAmount = data.accrualAmount ?? 0;
        merged.allowNegativeBalance = data.allowNegativeBalance ?? false;
    }
    // A balance already limits the type, so switching one on drops the yearly limit.
    if (data.hasBalance === true && data.yearlyLimit === undefined) merged.yearlyLimit = null;
    if (merged.accrualAmount === 0) {
        if (data.accrualInterval === undefined) merged.accrualInterval = null;
        if (data.accrualUnit === undefined) merged.accrualUnit = null;
    }
    if (data.isPaid === false && data.payMultiplier === undefined) merged.payMultiplier = 0;

    return merged;
}

// Mirrors the CHECK constraints of leave_policies, so a bad combination is a 422, not a 500.
function assertLeavePolicy(policy: LeavePolicyValues) {
    const unprocessable = (message: string) =>
        new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, message);

    if (
        !policy.hasBalance &&
        (policy.initialGrant > 0 || policy.accrualAmount > 0 || policy.allowNegativeBalance)
    ) {
        throw unprocessable(TIME_TYPE_MESSAGES.BALANCE_REQUIRED);
    }
    if (policy.hasBalance && policy.yearlyLimit !== null) {
        throw unprocessable(TIME_TYPE_MESSAGES.YEARLY_LIMIT_WITH_BALANCE);
    }
    const accrues = policy.accrualAmount > 0;
    const hasSchedule = policy.accrualInterval !== null && policy.accrualUnit !== null;
    const noSchedule = policy.accrualInterval === null && policy.accrualUnit === null;
    if (accrues ? !hasSchedule : !noSchedule) {
        throw unprocessable(TIME_TYPE_MESSAGES.ACCRUAL_INCOMPLETE);
    }
    if (policy.isPaid !== policy.payMultiplier > 0) {
        throw unprocessable(TIME_TYPE_MESSAGES.PAY_MULTIPLIER_MISMATCH);
    }
}

type TimeTypeRow = {
    id: string;
    type: TimeTypeCategory;
    name: string;
    codeName: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    workPolicy: { defaultMultiplier: DecimalLike } | null;
    leavePolicy: LeavePolicyRow | null;
};

export function serializeTimeType(row: TimeTypeRow) {
    return {
        id: row.id,
        type: row.type,
        name: row.name,
        codeName: row.codeName,
        isActive: row.isActive,
        // Only a suggestion for projects; LEAVE types have none.
        defaultMultiplier: row.workPolicy ? toNumber(row.workPolicy.defaultMultiplier) : null,
        // LEAVE only: how the type is earned and paid.
        leavePolicy: row.leavePolicy ? serializeLeavePolicy(row.leavePolicy) : null,
        // LEAVE only: the calendar absence approved requests of this type show as.
        eventType: row.type === "LEAVE" ? leaveEventType(row.codeName) : null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

// Company catalogue of WORK and LEAVE types. Types come from the seed; they are renamed or
// switched off here, never created or deleted, so every record pointing to one keeps it.
export class TimeTypeService {
    constructor(
        private readonly repository: TimeTypeRepository = timeTypeRepository,
        private readonly leaveBalances: LeaveBalanceService = leaveBalanceService,
    ) {}

    async getAll(companyId: string) {
        return (await this.repository.getList(companyId)).map(serializeTimeType);
    }

    async getById(companyId: string, id: string) {
        return serializeTimeType(await this.getOrThrow(companyId, id));
    }

    async update(companyId: string, id: string, data: TimeTypeUpdateInput) {
        const current = await this.getOrThrow(companyId, id);
        if (data.defaultMultiplier !== undefined && !current.workPolicy) {
            throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, TIME_TYPE_MESSAGES.NOT_WORK_TYPE);
        }
        if (data.name !== undefined) await this.assertNameFree(companyId, data.name, id);

        const toggles =
            current.leavePolicy !== null &&
            data.isActive !== undefined &&
            data.isActive !== current.isActive;
        if (!toggles) return serializeTimeType(await this.repository.update(companyId, id, data));

        // Switching a LEAVE type off or on pauses or restarts its accrual in the same transaction.
        return await this.leaveBalances.transaction(async (tx) => {
            // Re-read in the transaction: a concurrent toggle may have got there first.
            const changes = (await this.getOrThrow(companyId, id, tx)).isActive !== data.isActive;
            if (changes && !data.isActive) {
                await this.leaveBalances.beforeTypeDisabled(companyId, id, tx);
            }
            const updated = await this.repository.update(companyId, id, data, tx);
            if (changes && data.isActive) {
                await this.leaveBalances.afterTypeEnabled(companyId, id, tx);
            }

            return serializeTimeType(updated);
        });
    }

    // Balances are settled under the old policy first, so the change only affects what is
    // earned from now on; everything runs in one transaction with the balances.
    async updateLeavePolicy(companyId: string, id: string, data: LeavePolicyUpdateInput) {
        return await this.leaveBalances.transaction(async (tx) => {
            const current = await this.getOrThrow(companyId, id, tx);
            if (!current.leavePolicy) {
                throw new ApiError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    TIME_TYPE_MESSAGES.NOT_LEAVE_TYPE,
                );
            }

            const previous = toLeavePolicyValues(current.leavePolicy);
            const policy = mergeLeavePolicy(previous, data);
            assertLeavePolicy(policy);

            await this.leaveBalances.beforePolicyChange(companyId, id, tx);
            const updated = await this.repository.updateLeavePolicy(companyId, id, policy, tx);
            if (!updated) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);
            await this.leaveBalances.afterPolicyChange(companyId, id, previous, policy, tx);

            return serializeTimeType(updated);
        });
    }

    private async getOrThrow(companyId: string, id: string, tx?: Prisma.TransactionClient) {
        const row = await this.repository.getById(companyId, id, tx);
        if (!row) throw new ApiError(HttpStatus.NOT_FOUND, TIME_TYPE_MESSAGES.NOT_FOUND);

        return row;
    }

    private async assertNameFree(companyId: string, name: string, exceptId: string) {
        const existing = await this.repository.findByName(companyId, name);
        if (existing && existing.id !== exceptId) {
            throw new ApiError(HttpStatus.CONFLICT, TIME_TYPE_MESSAGES.NAME_TAKEN);
        }
    }
}

export const timeTypeService = new TimeTypeService();
