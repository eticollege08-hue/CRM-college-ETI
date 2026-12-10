import { Temporal } from "@js-temporal/polyfill";

import { HttpStatus } from "#constants/http-status.constants.js";
import { employeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import { userAccountService } from "#modules/user-accounts/user-account.service.js";
import { ApiError } from "#utils/error.util.js";
import {
    accrualPeriodEnd,
    completedAccrualPeriods,
    dateFromDb,
    dateToDb,
    localDate,
    minDate,
    todayLocal,
    workingDays,
} from "#utils/leave-accrual.util.js";

import {
    LEAVE_BALANCE_MESSAGES,
    LEAVE_TRANSACTION_DESCRIPTIONS,
    leaveTransactionKey,
} from "./leave-balance.constants.js";
import { leaveBalanceRepository } from "./leave-balance.repository.js";

import type { LeaveAccrualUnit, Prisma } from "@prisma/client";
import type { EmployeePersonalDataService } from "#modules/employees/employee-personal-data.service.js";
import type { UserAccountService } from "#modules/user-accounts/user-account.service.js";
import type { JWT } from "#types/common.types.js";
import type { AccrualSchedule } from "#utils/leave-accrual.util.js";
import type {
    LeaveBalanceRepository,
    LeaveBalanceRow,
    UsableLeaveRequest,
} from "./leave-balance.repository.js";
import type { LeaveTransactionListQuery } from "./leave-balance.types.js";

type Actor = Pick<JWT, "userId" | "role" | "companyId">;
type DecimalLike = { toString(): string };
type Tx = Prisma.TransactionClient;

// The parts of a leave policy that decide how a balance grows.
export type LeaveAccrualPolicy = {
    hasBalance: boolean;
    accrualInterval: number | null;
    accrualUnit: LeaveAccrualUnit | null;
};

// Amounts are Decimal(…, 2): summing whole cents keeps them exact.
const toCents = (value: DecimalLike) => Math.round(Number(value.toString()) * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

function scheduleOf(policy: LeaveAccrualPolicy & { accrualAmount?: DecimalLike }) {
    if (!policy.hasBalance || policy.accrualInterval === null || policy.accrualUnit === null) {
        return null;
    }
    if (policy.accrualAmount !== undefined && toCents(policy.accrualAmount) <= 0) return null;

    return { interval: policy.accrualInterval, unit: policy.accrualUnit } satisfies AccrualSchedule;
}

function sameSchedule(a: AccrualSchedule | null, b: AccrualSchedule | null) {
    return a?.interval === b?.interval && a?.unit === b?.unit;
}

// Accrual and leave usage stop at the dismissal day.
function untilDismissal(deletedAt: Date | null, day: Temporal.PlainDate) {
    return deletedAt ? minDate(localDate(deletedAt), day) : day;
}

function accrualLimit(row: LeaveBalanceRow, today: Temporal.PlainDate) {
    return untilDismissal(row.employee.deletedAt, today);
}

function serializeBalance(row: LeaveBalanceRow, today: Temporal.PlainDate) {
    const policy = row.timeType.leavePolicy;
    const schedule = policy ? scheduleOf(policy) : null;
    let nextAccrualDate: string | null = null;
    if (schedule && row.timeType.isActive) {
        const next = accrualPeriodEnd(
            dateFromDb(row.accrualAnchor),
            row.accruedPeriods + 1,
            schedule,
        );
        if (!row.employee.deletedAt || next.until(accrualLimit(row, today)).sign >= 0) {
            nextAccrualDate = next.toString();
        }
    }

    return {
        id: row.id,
        employeeId: row.employeeId,
        timeTypeId: row.timeTypeId,
        name: row.timeType.name,
        codeName: row.timeType.codeName,
        timeTypeIsActive: row.timeType.isActive,
        // Types without a balance are not limited; their balance always stays 0.
        hasBalance: policy?.hasBalance ?? false,
        allowNegativeBalance: policy?.allowNegativeBalance ?? false,
        balance: Number(row.balance.toString()),
        nextAccrualDate,
        updatedAt: row.updatedAt,
    };
}

// Leave balances are settled lazily: whoever reads or changes them first creates missing
// balances, applies pending initial grants and accrues every period that has ended. The
// `daily:process` script does the same for all companies.
export class LeaveBalanceService {
    constructor(
        private readonly repository: LeaveBalanceRepository = leaveBalanceRepository,
        private readonly personalData: EmployeePersonalDataService = employeePersonalDataService,
        private readonly userAccounts: UserAccountService = userAccountService,
    ) {}

    async transaction<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
        return await this.repository.transaction(operation);
    }

    async getBalances(actor: Actor, employeeId?: string) {
        const filter = { employeeId: await this.resolveEmployee(actor, employeeId) };
        const today = todayLocal();
        const rows = await this.repository.transaction(async (tx) => {
            await this.settle(actor.companyId, filter, tx, today);
            return await this.repository.getBalances(actor.companyId, filter, tx);
        });

        return rows.map((row) => serializeBalance(row, today));
    }

    async getTransactions(actor: Actor, query: LeaveTransactionListQuery) {
        const employeeId = await this.resolveEmployee(actor, query.employeeId);
        await this.repository.transaction((tx) => this.settle(actor.companyId, { employeeId }, tx));
        const rows = await this.repository.getTransactions(
            actor.companyId,
            { employeeId, ...(query.timeTypeId ? { timeTypeId: query.timeTypeId } : {}) },
            { skip: (query.page - 1) * query.limit, take: query.limit + 1 },
        );

        return {
            transactions: rows.slice(0, query.limit).map(({ balance, amount, ...row }) => ({
                ...row,
                amount: Number(amount.toString()),
                name: balance.timeType.name,
                codeName: balance.timeType.codeName,
            })),
            hasNext: rows.length > query.limit,
            page: query.page,
            limit: query.limit,
        };
    }

    // Runs inside the transaction that creates the employee.
    async initializeEmployee(companyId: string, employeeId: string, tx: Tx) {
        await this.settle(companyId, { employeeId }, tx);
    }

    async processCompany(companyId: string) {
        await this.repository.transaction((tx) => this.settle(companyId, {}, tx));
    }

    async processAll() {
        const companyIds = await this.repository.getCompanyIds();
        for (const companyId of companyIds) await this.processCompany(companyId);

        return companyIds.length;
    }

    // Brings every matching balance up to date with the current policy.
    async settle(
        companyId: string,
        filter: { employeeId?: string; timeTypeId?: string },
        tx: Tx,
        today: Temporal.PlainDate = todayLocal(),
    ) {
        await this.repository.createMissing(companyId, tx, filter.employeeId);
        const rows = await this.repository.getBalances(companyId, filter, tx);
        for (const row of rows) await this.settleBalance(companyId, row, tx, today);

        const requests = await this.repository.getUsableRequests(
            companyId,
            filter,
            dateToDb(today),
            tx,
        );
        for (const request of requests) await this.useLeaveDays(companyId, request, tx, today);
    }

    // Called inside the transaction that changes a LEAVE policy, around the write: `before`
    // accrues what the old policy earned, `after` moves accrual to the new schedule and applies
    // a grant the new policy introduces. Past transactions are never rewritten.
    async beforePolicyChange(companyId: string, timeTypeId: string, tx: Tx) {
        await this.settle(companyId, { timeTypeId }, tx);
    }

    async afterPolicyChange(
        companyId: string,
        timeTypeId: string,
        previous: LeaveAccrualPolicy & { accrualAmount: number },
        next: LeaveAccrualPolicy & { accrualAmount: number },
        tx: Tx,
    ) {
        const today = todayLocal();
        const oldSchedule = scheduleOf(previous);
        if (!sameSchedule(oldSchedule, scheduleOf(next))) {
            // The new schedule counts from the last period the old one completed, or from today
            // when nothing accrued before.
            const rows = await this.repository.getBalances(companyId, { timeTypeId }, tx);
            for (const row of rows) {
                const anchor = oldSchedule
                    ? accrualPeriodEnd(
                          dateFromDb(row.accrualAnchor),
                          row.accruedPeriods,
                          oldSchedule,
                      )
                    : today;
                await this.repository.rebase(companyId, row.id, dateToDb(anchor), tx);
            }
        }
        // A new or increased grant applies only to employees whose balance opens from now on.
        await this.repository.closePendingGrants(companyId, timeTypeId, tx);
        await this.settle(companyId, { timeTypeId }, tx, today);
    }

    // A switched-off LEAVE type stops accruing. Called in the transaction that switches it:
    // before switching off, what was earned so far accrues; after switching back on, accrual
    // restarts from today, so the periods while it was off earn nothing.
    async beforeTypeDisabled(companyId: string, timeTypeId: string, tx: Tx) {
        await this.settle(companyId, { timeTypeId }, tx);
    }

    async afterTypeEnabled(companyId: string, timeTypeId: string, tx: Tx) {
        const today = todayLocal();
        for (const row of await this.repository.getBalances(companyId, { timeTypeId }, tx)) {
            await this.repository.rebase(companyId, row.id, dateToDb(today), tx);
        }
        await this.settle(companyId, { timeTypeId }, tx, today);
    }

    // Called in the transaction that changes an employee's hire date. Accrued rows stay; only
    // balances that never accrued a period move their anchor to the new date, then catch up.
    async afterHireDateChange(companyId: string, employeeId: string, hireDate: Date, tx: Tx) {
        await this.repository.createMissing(companyId, tx, employeeId);
        for (const row of await this.repository.getBalances(companyId, { employeeId }, tx)) {
            if (row.accruedPeriods > 0) continue;
            if (await this.repository.hasAccruals(companyId, employeeId, row.timeTypeId, tx)) {
                continue;
            }
            await this.repository.rebase(companyId, row.id, hireDate, tx);
        }
        await this.settle(companyId, { employeeId }, tx);
    }

    private async settleBalance(
        companyId: string,
        row: LeaveBalanceRow,
        tx: Tx,
        today: Temporal.PlainDate,
    ) {
        const policy = row.timeType.leavePolicy;
        if (!policy?.hasBalance) return;
        const key = {
            companyId,
            employeeId: row.employeeId,
            timeTypeId: row.timeTypeId,
            balanceId: row.id,
        };

        const grant = toCents(policy.initialGrant);
        if (grant > 0 && row.grantedAt === null && !row.employee.deletedAt) {
            await this.repository.applyGrant(
                key,
                {
                    type: "ACCRUAL",
                    amount: fromCents(grant),
                    description: LEAVE_TRANSACTION_DESCRIPTIONS.INITIAL_GRANT,
                    idempotencyKey: leaveTransactionKey.grant(row.employeeId, row.timeTypeId),
                },
                tx,
            );
        }

        // A switched-off type keeps its balance and grant but earns no periods.
        if (!row.timeType.isActive) return;
        const schedule = scheduleOf(policy);
        if (!schedule) return;
        const anchor = dateFromDb(row.accrualAnchor);
        const completed = completedAccrualPeriods(anchor, accrualLimit(row, today), schedule);
        if (completed <= row.accruedPeriods) return;

        const amount = toCents(policy.accrualAmount);
        const transactions = [];
        for (let period = row.accruedPeriods + 1; period <= completed; period++) {
            transactions.push({
                type: "ACCRUAL" as const,
                amount: fromCents(amount),
                description: LEAVE_TRANSACTION_DESCRIPTIONS.accrual(
                    accrualPeriodEnd(anchor, period, schedule).toString(),
                ),
                idempotencyKey: leaveTransactionKey.accrual(
                    row.employeeId,
                    row.timeTypeId,
                    anchor.toString(),
                    period,
                ),
            });
        }
        const applied = await this.repository.applyAccrual(
            key,
            row.accruedPeriods,
            completed,
            fromCents(amount * transactions.length),
            transactions,
            tx,
        );
        if (!applied) {
            throw new ApiError(HttpStatus.CONFLICT, LEAVE_BALANCE_MESSAGES.TRANSACTION_CONFLICT);
        }
    }

    // Consumes the approved Mon–Fri days that have come (one USAGE row per day for types with a
    // balance) and completes the request after its last day.
    private async useLeaveDays(
        companyId: string,
        request: UsableLeaveRequest,
        tx: Tx,
        today: Temporal.PlainDate,
    ) {
        const end = untilDismissal(request.balance.employee.deletedAt, dateFromDb(request.endDate));
        const last = minDate(end, today);
        const from = request.usedThrough
            ? dateFromDb(request.usedThrough).add({ days: 1 })
            : dateFromDb(request.startDate);
        const consumes = Temporal.PlainDate.compare(from, last) <= 0;
        const days = consumes ? workingDays(from, last) : [];
        const completed = Temporal.PlainDate.compare(today, end) >= 0;
        if (days.length === 0 && !completed && !consumes) return;

        const transactions = request.balance.timeType.leavePolicy?.hasBalance
            ? days.map((day) => ({
                  type: "USAGE" as const,
                  amount: "-1.00",
                  description: LEAVE_TRANSACTION_DESCRIPTIONS.usage(day.toString()),
                  idempotencyKey: leaveTransactionKey.usage(request.id, day.toString()),
                  leaveRequestId: request.id,
              }))
            : [];
        const applied = await this.repository.applyUsage(
            {
                companyId,
                employeeId: request.employeeId,
                timeTypeId: request.timeTypeId,
                balanceId: request.balance.id,
            },
            request,
            {
                usedThrough: consumes ? dateToDb(last) : request.usedThrough,
                usedDays: request.usedDays + days.length,
                completed,
            },
            transactions,
            tx,
        );
        if (!applied) {
            throw new ApiError(HttpStatus.CONFLICT, LEAVE_BALANCE_MESSAGES.TRANSACTION_CONFLICT);
        }
    }

    // Same rule as salary-derived data: OWNER/HR see everyone in the company, a MANAGER also
    // sees direct subordinates, everyone sees themselves; anything else is 404.
    private async resolveEmployee(actor: Actor, employeeId?: string) {
        if (!employeeId) {
            const own = await this.userAccounts.getEmployeeByAccountId(actor.userId);
            if (!own || own.companyId !== actor.companyId) this.notFound();
            return own.id;
        }

        const employee = await this.repository.getEmployee(actor.companyId, employeeId);
        if (!employee || !(await this.personalData.mayAccess(actor, employee, "salary", "view"))) {
            this.notFound();
        }

        return employee.id;
    }

    private notFound(): never {
        throw new ApiError(HttpStatus.NOT_FOUND, LEAVE_BALANCE_MESSAGES.NOT_FOUND);
    }
}

export const leaveBalanceService = new LeaveBalanceService();
