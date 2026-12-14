import { Temporal } from "@js-temporal/polyfill";

import { localDate, workingDaysInYear } from "#utils/leave-accrual.util.js";

import type { LeaveAccrualUnit, LeaveRequestStatus } from "@prisma/client";
import type { LeaveBalanceService } from "#modules/leave-balances/leave-balance.service.js";
import type { LeaveRequestService } from "#modules/leave-requests/leave-request.service.js";
import type { TimeTypeService } from "#modules/time-types/time-type.service.js";

type Balance = Awaited<ReturnType<LeaveBalanceService["getBalances"]>>[number];
type LeaveRequest = Awaited<ReturnType<LeaveRequestService["list"]>>["leaveRequests"][number];
type Transactions = Awaited<ReturnType<LeaveBalanceService["getTransactions"]>>;
type TimeType = Awaited<ReturnType<TimeTypeService["getAll"]>>[number];

export type LeaveBankSource = {
    balances: Balance[];
    requests: LeaveRequest[];
    transactions: Transactions;
    timeTypes: TimeType[];
    today: Temporal.PlainDate;
};

const UNIT_NAMES: Record<LeaveAccrualUnit, string> = {
    DAY: "day",
    WEEK: "week",
    MONTH: "month",
    YEAR: "year",
};

const STATUS_LABELS: Record<LeaveRequestStatus, string> = {
    PENDING: "Pending",
    APPROVED: "Approved",
    COMPLETED: "Completed",
    REJECTED: "Rejected",
    CANCELLED: "Cancelled",
};

const DATE_FORMAT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

// Balances are Decimal(8, 2): whole cents keep sums exact, trailing zeros are dropped for display.
const toCents = (value: number) => Math.round(value * 100);
const formatDays = (cents: number) => String(Number((cents / 100).toFixed(2)));
const plural = (count: number, word: string) => `${word}${count === 1 ? "" : "s"}`;

export function formatLeaveDate(date: Temporal.PlainDate) {
    return date.toLocaleString("en-US", DATE_FORMAT);
}

function formatRange(start: Temporal.PlainDate, end: Temporal.PlainDate) {
    if (start.equals(end)) return formatLeaveDate(start);
    const startLabel =
        start.year === end.year
            ? start.toLocaleString("en-US", { month: "short", day: "numeric" })
            : formatLeaveDate(start);

    return `${startLabel} – ${formatLeaveDate(end)}`;
}

function accrualLabel(policy: NonNullable<TimeType["leavePolicy"]>) {
    if (policy.accrualAmount <= 0 || !policy.accrualUnit || !policy.accrualInterval) return null;
    const unit = UNIT_NAMES[policy.accrualUnit];
    const every =
        policy.accrualInterval === 1
            ? unit
            : `${policy.accrualInterval} ${plural(policy.accrualInterval, unit)}`;
    const amount = toCents(policy.accrualAmount);

    return `+${formatDays(amount)} ${plural(amount / 100, "day")} every ${every}`;
}

// Approved days not taken yet are already promised: the request form checks the balance minus
// them (see LeaveRequestService.assertBalance). Pending days are shown apart, as they may still
// be rejected.
function reservations(requests: LeaveRequest[]) {
    const reserved = new Map<string, number>();
    const pending = new Map<string, number>();
    for (const request of requests) {
        if (request.status === "APPROVED") {
            const left = request.days - request.usedDays;
            reserved.set(request.timeTypeId, (reserved.get(request.timeTypeId) ?? 0) + left);
        } else if (request.status === "PENDING") {
            pending.set(request.timeTypeId, (pending.get(request.timeTypeId) ?? 0) + request.days);
        }
    }

    return { reserved, pending };
}

// Mon–Fri days of a request in the given year, as LeaveRequestService counts the yearly limit.
function daysInYear(request: LeaveRequest, year: number) {
    return workingDaysInYear(
        Temporal.PlainDate.from(request.startDate),
        Temporal.PlainDate.from(request.endDate),
        year,
    );
}

function serializeTransaction(transaction: Transactions["transactions"][number]) {
    const cents = toCents(transaction.amount);

    return {
        id: transaction.id,
        name: transaction.name,
        description: transaction.description,
        kind: cents >= 0 ? "accrual" : "usage",
        amount: `${cents >= 0 ? "+" : "−"}${formatDays(Math.abs(cents))}`,
        date: formatLeaveDate(localDate(transaction.createdAt)),
    };
}

export function buildLeaveBank({
    balances,
    requests,
    transactions,
    timeTypes,
    today,
}: LeaveBankSource) {
    const policies = new Map(timeTypes.map((type) => [type.id, type.leavePolicy]));
    const { reserved, pending } = reservations(requests);
    const visible = balances.filter((balance) => balance.timeTypeIsActive);
    // This year's days of types without a balance: taken (approved or completed) and pending,
    // which also holds its days against a yearly limit.
    const taken = new Map<string, number>();
    const pendingThisYear = new Map<string, number>();
    for (const request of requests) {
        const days = daysInYear(request, today.year);
        const target =
            request.status === "APPROVED" || request.status === "COMPLETED"
                ? taken
                : request.status === "PENDING"
                  ? pendingThisYear
                  : null;
        target?.set(request.timeTypeId, (target.get(request.timeTypeId) ?? 0) + days);
    }

    const banks = visible
        .filter((balance) => balance.hasBalance)
        .map((balance) => {
            const policy = policies.get(balance.timeTypeId) ?? null;
            const balanceCents = toCents(balance.balance);
            const reservedCents = (reserved.get(balance.timeTypeId) ?? 0) * 100;
            const availableCents = balanceCents - reservedCents;
            // The bar shows how much of the balance is still free; a negative balance is empty.
            const share = balanceCents > 0 ? Math.max(availableCents, 0) / balanceCents : 0;

            return {
                timeTypeId: balance.timeTypeId,
                name: balance.name,
                codeName: balance.codeName,
                isPaid: policy?.isPaid ?? false,
                balance: formatDays(balanceCents),
                available: formatDays(availableCents),
                availableValue: availableCents / 100,
                isNegative: availableCents < 0,
                reserved: formatDays(reservedCents),
                pending: formatDays((pending.get(balance.timeTypeId) ?? 0) * 100),
                percent: Math.round(share * 100),
                accrual: policy ? accrualLabel(policy) : null,
                nextAccrual: balance.nextAccrualDate
                    ? formatLeaveDate(Temporal.PlainDate.from(balance.nextAccrualDate))
                    : null,
                allowNegative: balance.allowNegativeBalance,
            };
        });

    const counted = visible
        .filter((balance) => !balance.hasBalance)
        .map((balance) => {
            const policy = policies.get(balance.timeTypeId) ?? null;
            const takenDays = taken.get(balance.timeTypeId) ?? 0;
            const pendingDays = pendingThisYear.get(balance.timeTypeId) ?? 0;
            const limit = policy?.yearlyLimit ?? null;
            const left = limit === null ? null : Math.max(limit - takenDays - pendingDays, 0);

            return {
                timeTypeId: balance.timeTypeId,
                name: balance.name,
                isPaid: policy?.isPaid ?? false,
                taken: takenDays,
                takenLabel: `${takenDays} ${plural(takenDays, "day")}`,
                pending: pendingDays,
                limit,
                limitLabel: limit === null ? null : formatDays(toCents(limit)),
                left: left === null ? null : formatDays(toCents(left)),
                leftValue: left,
                isExhausted: left === 0,
                // Like a balance card, the bar shows how much of the limit is still free.
                percent: limit === null || left === null ? 0 : Math.round((left / limit) * 100),
            };
        });
    const limited = counted.filter((type) => type.limit !== null);
    const unlimited = counted.filter((type) => type.limit === null);

    const requestRows = requests.map((request) => {
        const start = Temporal.PlainDate.from(request.startDate);
        const end = Temporal.PlainDate.from(request.endDate);
        // Same rule as LeaveRequestService.cancel: pending, or approved before its first day.
        const cancellable =
            request.status === "PENDING" ||
            (request.status === "APPROVED" && Temporal.PlainDate.compare(start, today) > 0);

        return {
            id: request.id,
            timeTypeId: request.timeTypeId,
            name: request.name,
            period: formatRange(start, end),
            days: request.days,
            daysLabel: `${request.days} ${plural(request.days, "day")}`,
            usedDays: request.usedDays,
            daysThisYear: daysInYear(request, today.year),
            status: request.status,
            statusLabel: STATUS_LABELS[request.status],
            comment: request.comment,
            rejectionReason: request.rejectionReason,
            cancellable,
            isUpcoming: Temporal.PlainDate.compare(end, today) >= 0,
        };
    });

    return {
        year: today.year,
        resetsOn: formatLeaveDate(
            Temporal.PlainDate.from({ year: today.year + 1, month: 1, day: 1 }),
        ),
        banks,
        limited,
        unlimited,
        requests: requestRows,
        activeRequestCount: requestRows.filter(
            (request) => request.status === "PENDING" || request.status === "APPROVED",
        ).length,
        transactions: transactions.transactions.map(serializeTransaction),
        transactionsHasNext: transactions.hasNext,
        transactionsLimit: transactions.limit,
    };
}

type LeaveBank = ReturnType<typeof buildLeaveBank>;

// What the leave request form shows next to each type: what is free now and what is pending.
export function leaveFormSummary(bank: LeaveBank) {
    const types: Record<string, Record<string, unknown>> = {};
    for (const card of bank.banks) {
        types[card.timeTypeId] = {
            kind: "balance",
            available: card.availableValue,
            pending: Number(card.pending),
            allowNegative: card.allowNegative,
        };
    }
    for (const type of [...bank.limited, ...bank.unlimited]) {
        types[type.timeTypeId] =
            type.limit === null
                ? { kind: "none", taken: type.taken, pending: type.pending }
                : { kind: "limit", limit: type.limit, left: type.leftValue, pending: type.pending };
    }

    return { year: bank.year, types };
}
