import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";

import {
    buildLeaveBank,
    leaveFormSummary,
} from "../../src/modules/auth-ssr/auth-ssr.leave-bank.js";

import type { LeaveBankSource } from "../../src/modules/auth-ssr/auth-ssr.leave-bank.js";

const PTO = "pto-type";
const SICK = "sick-type";
const today = Temporal.PlainDate.from("2026-12-11");

const balance = (overrides: Partial<LeaveBankSource["balances"][number]>) => ({
    id: "balance-id",
    employeeId: "employee-id",
    timeTypeId: PTO,
    name: "Paid Time Off",
    codeName: "paid_time_off",
    timeTypeIsActive: true,
    hasBalance: true,
    allowNegativeBalance: false,
    balance: 10.5,
    nextAccrualDate: "2027-01-01",
    updatedAt: new Date("2026-12-10T00:00:00.000Z"),
    ...overrides,
});

const request = (overrides: Partial<LeaveBankSource["requests"][number]>) => ({
    id: "request-id",
    employeeId: "employee-id",
    timeTypeId: PTO,
    days: 2,
    usedDays: 0,
    status: "APPROVED" as const,
    comment: null,
    reviewedById: null,
    reviewedAt: null,
    rejectionReason: null,
    cancelledAt: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    startDate: "2027-01-04",
    endDate: "2027-01-05",
    name: "Paid Time Off",
    codeName: "paid_time_off",
    ...overrides,
});

const policy = {
    hasBalance: true,
    initialGrant: 5,
    accrualAmount: 2,
    accrualInterval: 1,
    accrualUnit: "MONTH" as const,
    allowNegativeBalance: false,
    isPaid: true,
    payMultiplier: 1,
    yearlyLimit: null as number | null,
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
};

const timeType = (id: string, leavePolicy: typeof policy) => ({
    id,
    type: "LEAVE" as const,
    name: id,
    codeName: id,
    isActive: true,
    defaultMultiplier: null,
    leavePolicy,
    eventType: "VACATION" as const,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});

const source = (overrides: Partial<LeaveBankSource> = {}): LeaveBankSource => ({
    balances: [balance({})],
    requests: [],
    transactions: { transactions: [], hasNext: false, page: 1, limit: 10 },
    timeTypes: [timeType(PTO, policy)],
    today,
    ...overrides,
});

describe("buildLeaveBank", () => {
    it("subtracts approved days not taken yet and shows pending days apart", () => {
        const bank = buildLeaveBank(
            source({
                requests: [
                    request({ id: "approved", days: 3, usedDays: 1 }),
                    request({ id: "pending", status: "PENDING", days: 4 }),
                    request({ id: "done", status: "COMPLETED", days: 5, usedDays: 5 }),
                ],
            }),
        );

        expect(bank.banks).toEqual([
            expect.objectContaining({
                name: "Paid Time Off",
                isPaid: true,
                balance: "10.5",
                available: "8.5",
                availableValue: 8.5,
                reserved: "2",
                pending: "4",
                percent: 81,
                accrual: "+2 days every month",
                nextAccrual: "Jan 1, 2027",
                isNegative: false,
            }),
        ]);
        expect(bank.activeRequestCount).toBe(2);
    });

    it("lists types without a balance separately and hides switched-off types", () => {
        const bank = buildLeaveBank(
            source({
                balances: [
                    balance({ timeTypeId: SICK, name: "Paid Sick Leave", hasBalance: false }),
                    balance({ timeTypeId: "off", name: "Old type", timeTypeIsActive: false }),
                ],
                timeTypes: [timeType(SICK, { ...policy, hasBalance: false })],
            }),
        );

        expect(bank.banks).toEqual([]);
        expect(bank.limited).toEqual([]);
        expect(bank.unlimited).toEqual([
            expect.objectContaining({
                timeTypeId: SICK,
                name: "Paid Sick Leave",
                isPaid: true,
                taken: 0,
                takenLabel: "0 days",
                limit: null,
            }),
        ]);
    });

    it("counts this year's taken and pending weekdays against a yearly limit", () => {
        const bank = buildLeaveBank(
            source({
                balances: [balance({ timeTypeId: SICK, name: "Unpaid Leave", hasBalance: false })],
                requests: [
                    // Mon 2026-03-02 – Fri 2026-03-06: five weekdays.
                    request({
                        id: "taken",
                        timeTypeId: SICK,
                        status: "COMPLETED",
                        startDate: "2026-03-02",
                        endDate: "2026-03-06",
                    }),
                    // Wed 2026-12-30 – Fri 2027-01-01: only two of the days fall in 2026.
                    request({
                        id: "new-year",
                        timeTypeId: SICK,
                        startDate: "2026-12-30",
                        endDate: "2027-01-01",
                    }),
                    // Pending days of this year hold the limit too; next year's do not.
                    request({
                        id: "pending",
                        timeTypeId: SICK,
                        status: "PENDING",
                        startDate: "2026-12-14",
                        endDate: "2026-12-15",
                    }),
                    request({ id: "next-year", timeTypeId: SICK, status: "PENDING" }),
                    request({ id: "rejected", timeTypeId: SICK, status: "REJECTED" }),
                    request({
                        id: "last-year",
                        timeTypeId: SICK,
                        status: "COMPLETED",
                        startDate: "2025-06-02",
                        endDate: "2025-06-03",
                    }),
                ],
                timeTypes: [
                    timeType(SICK, {
                        ...policy,
                        hasBalance: false,
                        isPaid: false,
                        yearlyLimit: 15,
                    }),
                ],
            }),
        );

        expect(bank.year).toBe(2026);
        expect(bank.unlimited).toEqual([]);
        expect(bank.limited).toEqual([
            {
                timeTypeId: SICK,
                name: "Unpaid Leave",
                isPaid: false,
                taken: 7,
                takenLabel: "7 days",
                pending: 2,
                limit: 15,
                limitLabel: "15",
                left: "6",
                leftValue: 6,
                isExhausted: false,
                percent: 40,
            },
        ]);
        expect(bank.requests.find((row) => row.id === "new-year")?.daysThisYear).toBe(2);
    });

    it("marks a yearly limit that is used up", () => {
        const [type] = buildLeaveBank(
            source({
                balances: [balance({ timeTypeId: SICK, hasBalance: false })],
                // Mon 2026-03-02 – Tue 2026-03-03 is two weekdays, the whole limit.
                requests: [
                    request({
                        timeTypeId: SICK,
                        status: "COMPLETED",
                        startDate: "2026-03-02",
                        endDate: "2026-03-03",
                    }),
                ],
                timeTypes: [timeType(SICK, { ...policy, hasBalance: false, yearlyLimit: 2 })],
            }),
        ).limited;

        expect(type).toMatchObject({ left: "0", isExhausted: true, percent: 0 });
    });

    it("marks a balance below zero as negative with an empty meter", () => {
        const [card] = buildLeaveBank(
            source({
                balances: [balance({ balance: 1, allowNegativeBalance: true })],
                requests: [request({ days: 3 })],
                timeTypes: [timeType(PTO, { ...policy, accrualAmount: 1, accrualInterval: 3 })],
            }),
        ).banks;

        expect(card).toMatchObject({
            available: "-2",
            isNegative: true,
            percent: 0,
            allowNegative: true,
            accrual: "+1 day every 3 months",
        });
    });

    it("offers cancelling only pending requests and approved ones before their first day", () => {
        const { requests } = buildLeaveBank(
            source({
                requests: [
                    request({ id: "pending", status: "PENDING", startDate: "2026-12-01" }),
                    request({ id: "future", startDate: "2026-12-12", endDate: "2026-12-12" }),
                    request({ id: "started", startDate: "2026-12-11", endDate: "2026-12-14" }),
                    request({ id: "rejected", status: "REJECTED", rejectionReason: "Busy" }),
                ],
            }),
        );

        expect(requests.map(({ id, cancellable }) => [id, cancellable])).toEqual([
            ["pending", true],
            ["future", true],
            ["started", false],
            ["rejected", false],
        ]);
        expect(requests[1]).toMatchObject({ period: "Dec 12, 2026", daysLabel: "2 days" });
        expect(requests[2]?.period).toBe("Dec 11 – Dec 14, 2026");
        expect(requests[3]).toMatchObject({ statusLabel: "Rejected", rejectionReason: "Busy" });
    });

    it("formats balance history amounts with their sign and local date", () => {
        const { transactions, transactionsHasNext } = buildLeaveBank(
            source({
                transactions: {
                    transactions: [
                        {
                            id: "t1",
                            employeeId: "employee-id",
                            timeTypeId: PTO,
                            type: "USAGE",
                            amount: -1,
                            description: "Leave on 2026-09-15",
                            leaveRequestId: "request-id",
                            createdAt: new Date("2026-12-31T22:30:00.000Z"),
                            name: "Paid Time Off",
                            codeName: "paid_time_off",
                        },
                        {
                            id: "t2",
                            employeeId: "employee-id",
                            timeTypeId: PTO,
                            type: "ACCRUAL",
                            amount: 1.25,
                            description: "Initial grant",
                            leaveRequestId: null,
                            createdAt: new Date("2026-12-01T10:00:00.000Z"),
                            name: "Paid Time Off",
                            codeName: "paid_time_off",
                        },
                    ],
                    hasNext: true,
                    page: 1,
                    limit: 10,
                },
            }),
        );

        expect(transactions).toEqual([
            expect.objectContaining({ kind: "usage", amount: "−1", date: "Jan 1, 2027" }),
            expect.objectContaining({ kind: "accrual", amount: "+1.25", date: "Dec 1, 2026" }),
        ]);
        expect(transactionsHasNext).toBe(true);
    });

    it("gives the leave form what is free for each type and when limits reset", () => {
        const NONE = "none-type";
        const bank = buildLeaveBank(
            source({
                balances: [
                    balance({}),
                    balance({ timeTypeId: SICK, hasBalance: false }),
                    balance({ timeTypeId: NONE, hasBalance: false }),
                ],
                requests: [
                    request({ id: "booked", status: "APPROVED" }),
                    request({
                        id: "sick",
                        timeTypeId: SICK,
                        status: "PENDING",
                        startDate: "2026-12-14",
                        endDate: "2026-12-15",
                    }),
                ],
                timeTypes: [
                    timeType(PTO, policy),
                    timeType(SICK, { ...policy, hasBalance: false, yearlyLimit: 10 }),
                    timeType(NONE, { ...policy, hasBalance: false }),
                ],
            }),
        );

        expect(bank.resetsOn).toBe("Jan 1, 2027");
        expect(leaveFormSummary(bank)).toEqual({
            year: 2026,
            types: {
                [PTO]: { kind: "balance", available: 8.5, pending: 0, allowNegative: false },
                [SICK]: { kind: "limit", limit: 10, left: 8, pending: 2 },
                [NONE]: { kind: "none", taken: 0, pending: 0 },
            },
        });
    });
});
