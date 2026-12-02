import prisma from "#config/prisma.config.js";
import { toNameKey } from "#modules/time-types/time-type.repository.js";

// Company preset of hour types, offered by the frontend for a project; multipliers scale the hourly pay.
export const DEFAULT_TIME_TYPES = [
    { name: "Work", multiplier: 1.0 },
    { name: "Overtime Work", multiplier: 2.0 },
    { name: "Holiday Work", multiplier: 2.0 },
    { name: "Paid Time Off", multiplier: 1.0 },
    { name: "Unpaid Leave", multiplier: 0.0 },
    { name: "Paid Sick Leave", multiplier: 1.0 },
    { name: "Paid Public Holiday", multiplier: 1.0 },
    { name: "Unpaid Sick Leave", multiplier: 0.0 },
    { name: "Personal Leave", multiplier: 1.0 },
    { name: "Training", multiplier: 1.0 },
    { name: "Paid Day Off", multiplier: 0.8 },
    { name: "Unpaid Day Off", multiplier: 0.0 },
] as const;

// Idempotent: a name the company already has is skipped, so edited multipliers stay untouched.
// Projects are not touched: their types are created through the project time type API.
export async function seedTimeTypes() {
    const companies = await prisma.company.findMany({
        where: { deletedAt: null },
        select: { id: true },
    });

    for (const company of companies) {
        const existing = await prisma.employeeTimeType.findMany({
            where: { companyId: company.id },
            select: { name: true },
        });
        const existingNames = new Set(existing.map((type) => type.name.toLowerCase()));
        const missing = DEFAULT_TIME_TYPES.filter(
            (type) => !existingNames.has(type.name.toLowerCase()),
        );
        if (missing.length === 0) continue;

        await prisma.employeeTimeType.createMany({
            data: missing.map((type) => ({
                ...type,
                companyId: company.id,
                nameKey: toNameKey(type.name),
            })),
            // The unique name key protects against a concurrent run creating the same type.
            skipDuplicates: true,
        });
    }
}
