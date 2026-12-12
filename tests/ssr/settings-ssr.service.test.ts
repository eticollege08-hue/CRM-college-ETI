import { afterEach, describe, expect, it, vi } from "vitest";

import { settingsPageService } from "../../src/modules/settings-ssr/settings-ssr.service.js";
import { timeTypeService } from "../../src/modules/time-types/time-type.service.js";

vi.mock("../../src/modules/time-types/time-type.service.js", () => ({
    timeTypeService: { getAll: vi.fn() },
}));

type TimeTypes = Awaited<ReturnType<typeof timeTypeService.getAll>>;

describe("settingsPageService.getPageData", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("splits time types by category", async () => {
        const work = { id: "w1", type: "WORK", isActive: true };
        const overtime = { id: "w2", type: "WORK", isActive: false };
        const vacation = { id: "l1", type: "LEAVE", isActive: true };
        vi.mocked(timeTypeService.getAll).mockResolvedValue([
            work,
            overtime,
            vacation,
        ] as unknown as TimeTypes);

        const data = await settingsPageService.getPageData("company");

        expect(timeTypeService.getAll).toHaveBeenCalledExactlyOnceWith("company");
        expect(data).toEqual({
            workTypes: [work, overtime],
            leaveTypes: [vacation],
        });
    });

    it("returns empty lists for a company without data", async () => {
        vi.mocked(timeTypeService.getAll).mockResolvedValue([]);

        const data = await settingsPageService.getPageData("company");

        expect(data).toEqual({ workTypes: [], leaveTypes: [] });
    });
});
