import prisma from "#config/prisma.config.js";
import { toNameKey } from "#modules/time-types/time-type.repository.js";

import type { TimeTypeCategory } from "@prisma/client";

type SystemTimeType = {
    codeName: string;
    type: TimeTypeCategory;
    name: string;
    // WORK only: the multiplier a project is offered when it adds the type.
    defaultMultiplier?: number;
};

// System types every company gets. codeName is the stable identity: names may be edited later,
// so the seed never matches by name and never changes an existing type.
export const SYSTEM_TIME_TYPES: readonly SystemTimeType[] = [
    { codeName: "work", type: "WORK", name: "Work", defaultMultiplier: 1.0 },
    { codeName: "overtime_work", type: "WORK", name: "Overtime Work", defaultMultiplier: 2.0 },
    { codeName: "holiday_work", type: "WORK", name: "Holiday Work", defaultMultiplier: 2.0 },
    { codeName: "training", type: "WORK", name: "Training", defaultMultiplier: 1.0 },
    { codeName: "paid_time_off", type: "LEAVE", name: "Paid Time Off" },
    { codeName: "unpaid_leave", type: "LEAVE", name: "Unpaid Leave" },
    { codeName: "paid_sick_leave", type: "LEAVE", name: "Paid Sick Leave" },
    { codeName: "unpaid_sick_leave", type: "LEAVE", name: "Unpaid Sick Leave" },
    { codeName: "personal_leave", type: "LEAVE", name: "Personal Leave" },
    { codeName: "paid_day_off", type: "LEAVE", name: "Paid Day Off" },
    { codeName: "unpaid_day_off", type: "LEAVE", name: "Unpaid Day Off" },
];

// Gives one company the system types it is missing. Idempotent: a code the company already has
// is skipped, as is a type whose name the company already uses (its unique key), so edited names,
// switched-off types and changed default multipliers stay untouched. Policies are only added
// to WORK types that have none.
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

    const workTypes = await prisma.timeType.findMany({
        where: {
            companyId,
            type: "WORK",
            workPolicy: null,
            codeName: { in: SYSTEM_TIME_TYPES.map((type) => type.codeName) },
        },
        select: { id: true, codeName: true },
    });
    if (workTypes.length === 0) return;

    const defaults = new Map(
        SYSTEM_TIME_TYPES.map((type) => [type.codeName, type.defaultMultiplier ?? 1]),
    );

    await prisma.workTimePolicy.createMany({
        data: workTypes.map((type) => ({
            timeTypeId: type.id,
            companyId,
            defaultMultiplier: defaults.get(type.codeName) ?? 1,
        })),
        skipDuplicates: true,
    });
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
