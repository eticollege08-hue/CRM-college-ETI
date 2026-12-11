import prisma from "#config/prisma.config.js";
import { toNameKey } from "#modules/time-types/time-type.repository.js";

import type { LeaveAccrualUnit } from "@prisma/client";

export type SystemLeavePolicy = {
    hasBalance: boolean;
    initialGrant: number;
    accrualAmount: number;
    accrualInterval: number | null;
    accrualUnit: LeaveAccrualUnit | null;
    isPaid: boolean;
    payMultiplier: number;
};

type SystemTimeType =
    | { codeName: string; type: "WORK"; name: string; defaultMultiplier: number }
    | { codeName: string; type: "LEAVE"; name: string; leavePolicy: SystemLeavePolicy };

// New companies start without grants, accrual or yearly limits; each company sets its own
// through the leave policy API.
const NO_ACCRUAL = {
    initialGrant: 0,
    accrualAmount: 0,
    accrualInterval: null,
    accrualUnit: null,
} as const;

const NO_BALANCE = { hasBalance: false, ...NO_ACCRUAL } as const;

// System types every company gets. codeName is the stable identity: names may be edited later,
// so the seed never matches by name and never changes an existing type or policy. The leave
// policies are neutral starting points; each company configures its own.
export const SYSTEM_TIME_TYPES: readonly SystemTimeType[] = [
    { codeName: "work", type: "WORK", name: "Work", defaultMultiplier: 1.0 },
    { codeName: "overtime_work", type: "WORK", name: "Overtime Work", defaultMultiplier: 2.0 },
    { codeName: "training", type: "WORK", name: "Training", defaultMultiplier: 1.0 },
    {
        codeName: "paid_time_off",
        type: "LEAVE",
        name: "Paid Time Off",
        leavePolicy: { hasBalance: true, ...NO_ACCRUAL, isPaid: true, payMultiplier: 1.0 },
    },
    {
        codeName: "unpaid_leave",
        type: "LEAVE",
        name: "Unpaid Leave",
        leavePolicy: { ...NO_BALANCE, isPaid: false, payMultiplier: 0 },
    },
    {
        codeName: "paid_sick_leave",
        type: "LEAVE",
        name: "Paid Sick Leave",
        // Not limited by a balance: sickness is approved case by case.
        leavePolicy: { ...NO_BALANCE, isPaid: true, payMultiplier: 1.0 },
    },
    {
        codeName: "unpaid_sick_leave",
        type: "LEAVE",
        name: "Unpaid Sick Leave",
        leavePolicy: { ...NO_BALANCE, isPaid: false, payMultiplier: 0 },
    },
    {
        codeName: "personal_leave",
        type: "LEAVE",
        name: "Personal Leave",
        leavePolicy: { hasBalance: true, ...NO_ACCRUAL, isPaid: true, payMultiplier: 1.0 },
    },
    {
        codeName: "paid_day_off",
        type: "LEAVE",
        name: "Paid Day Off",
        leavePolicy: { hasBalance: true, ...NO_ACCRUAL, isPaid: true, payMultiplier: 0.8 },
    },
    {
        codeName: "unpaid_day_off",
        type: "LEAVE",
        name: "Unpaid Day Off",
        leavePolicy: { ...NO_BALANCE, isPaid: false, payMultiplier: 0 },
    },
];

const SYSTEM_CODES = SYSTEM_TIME_TYPES.map((type) => type.codeName);

// Gives one company the system types it is missing, with their policies. Idempotent: a code the
// company already has is skipped, as is a type whose name the company already uses (its unique
// key), so edited names, switched-off types and changed policies stay untouched. Policies are
// only added to system types that have none.
export async function provisionTimeTypes(companyId: string) {
    await prisma.timeType.createMany({
        data: SYSTEM_TIME_TYPES.map(({ codeName, type, name }) => ({
            companyId,
            codeName,
            type,
            name,
            nameKey: toNameKey(name),
        })),
        skipDuplicates: true,
    });

    const withoutPolicy = await prisma.timeType.findMany({
        where: {
            companyId,
            codeName: { in: SYSTEM_CODES },
            OR: [
                { type: "WORK", workPolicy: null },
                { type: "LEAVE", leavePolicy: null },
            ],
        },
        select: { id: true, codeName: true, type: true },
    });
    if (withoutPolicy.length === 0) return;

    const byCode = new Map(SYSTEM_TIME_TYPES.map((type) => [type.codeName, type]));
    const workPolicies = [];
    const leavePolicies = [];
    for (const row of withoutPolicy) {
        const system = byCode.get(row.codeName);
        // A type that is not the system one under this code gets nothing rather than a wrong policy.
        if (system?.type !== row.type) continue;
        if (system?.type === "WORK") {
            workPolicies.push({
                timeTypeId: row.id,
                companyId,
                defaultMultiplier: system.defaultMultiplier,
            });
        } else if (system?.type === "LEAVE") {
            leavePolicies.push({ timeTypeId: row.id, companyId, ...system.leavePolicy });
        }
    }

    if (workPolicies.length > 0) {
        await prisma.workTimePolicy.createMany({ data: workPolicies, skipDuplicates: true });
    }
    if (leavePolicies.length > 0) {
        await prisma.leavePolicy.createMany({ data: leavePolicies, skipDuplicates: true });
    }
}

// Projects are not touched: their types are added through the project time type API.
export async function seedTimeTypes() {
    const companies = await prisma.company.findMany({
        where: { deletedAt: null },
        select: { id: true },
    });

    for (const company of companies) {
        await provisionTimeTypes(company.id);
    }
}
