import { describe, expect, it } from "vitest";

import { buildHomeLeave } from "../../src/modules/auth-ssr/auth-ssr.home-leave.js";

type Bank = Parameters<typeof buildHomeLeave>[0];

const bank = {
    year: 2026,
    banks: [
        { timeTypeId: "day-off", codeName: "paid_day_off", name: "Day Off", available: "4" },
        { timeTypeId: "pto", codeName: "paid_time_off", name: "Paid Time Off", available: "8.5" },
    ],
    limited: [{ timeTypeId: "sick", name: "Sick", left: "7", limitLabel: "10" }],
    unlimited: [{ timeTypeId: "unpaid", name: "Unpaid", taken: 3 }],
} as unknown as Bank;

describe("buildHomeLeave", () => {
    it("offers every leave type and starts with vacation", () => {
        const home = buildHomeLeave(bank);

        expect(home.types).toEqual([
            { id: "day-off", name: "Day Off", value: "4", unit: "days left" },
            { id: "pto", name: "Paid Time Off", value: "8.5", unit: "days left" },
            { id: "sick", name: "Sick", value: "7", unit: "of 10 days left" },
            { id: "unpaid", name: "Unpaid", value: "3", unit: "days used in 2026" },
        ]);
        expect(home.selected?.id).toBe("pto");
    });

    it("falls back to the first type, or to nothing, without vacation", () => {
        expect(buildHomeLeave({ ...bank, banks: [] }).selected?.id).toBe("sick");
        expect(buildHomeLeave({ ...bank, banks: [], limited: [], unlimited: [] }).selected).toBe(
            null,
        );
    });
});
