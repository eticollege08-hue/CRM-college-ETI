import type { buildLeaveBank } from "./auth-ssr.leave-bank.js";

type LeaveBank = ReturnType<typeof buildLeaveBank>;

// The choices of the home page's leave balance card: one per active leave type of the bank.
export function buildHomeLeave(bank: LeaveBank) {
    const types = [
        ...bank.banks.map((card) => ({
            id: card.timeTypeId,
            name: card.name,
            value: card.available,
            unit: "days left",
        })),
        ...bank.limited.map((type) => ({
            id: type.timeTypeId,
            name: type.name,
            value: type.left,
            unit: `of ${type.limitLabel} days left`,
        })),
        ...bank.unlimited.map((type) => ({
            id: type.timeTypeId,
            name: type.name,
            value: String(type.taken),
            unit: `days used in ${bank.year}`,
        })),
    ];
    // Vacation leads until the employee picks another type on the page.
    const vacationId = bank.banks.find((card) => card.codeName === "paid_time_off")?.timeTypeId;

    return { types, selected: types.find((type) => type.id === vacationId) ?? types[0] ?? null };
}
