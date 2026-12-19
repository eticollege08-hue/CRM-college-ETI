import { describe, expect, it, vi } from "vitest";

import { calendarPageService } from "../../src/modules/calendar-ssr/calendar-ssr.service.js";
import { employeeService } from "../../src/modules/employees/employee.service.js";
import { eventService } from "../../src/modules/events/event.service.js";
import { roomsService } from "../../src/modules/rooms/rooms.service.js";

vi.mock("../../src/modules/employees/employee.service.js", () => ({
    employeeService: { getAll: vi.fn() },
}));
vi.mock("../../src/modules/events/event.service.js", () => ({
    eventService: { getRange: vi.fn() },
}));
vi.mock("../../src/modules/rooms/rooms.service.js", () => ({
    roomsService: { getAll: vi.fn(), getTagCatalog: vi.fn() },
}));

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";

describe("calendarPageService", () => {
    it("loads a zone-aware month, the company's events and only public employee picker fields", async () => {
        vi.mocked(employeeService.getAll).mockResolvedValue([
            {
                id: "employee",
                companyId,
                fullName: "Employee",
                imageId: null,
                photoFileId: null,
                certifications: [],
                experience: null,
                deletedAt: null,
                hireDate: new Date("2026-12-05T00:00:00.000Z"),
                position: "HR",
                phoneNumber: null,
                slack: null,
                telegram: null,
                viber: null,
                whatsapp: null,
                discord: null,
                userAccount: null,
            },
        ]);
        vi.mocked(eventService.getRange).mockResolvedValue([]);
        vi.mocked(roomsService.getAll).mockResolvedValue([]);
        vi.mocked(roomsService.getTagCatalog).mockResolvedValue({
            predefined: [],
            custom: [],
            all: [],
        });
        const data = await calendarPageService.getPageData(
            {
                month: "2026-10",
                timeZone: "Europe/Kyiv",
            },
            companyId,
        );
        expect(eventService.getRange).toHaveBeenCalledWith(
            {
                from: "2026-09-30T21:00:00.000Z",
                to: "2026-10-31T22:00:00.000Z",
                timeZone: "Europe/Kyiv",
                scope: "mine",
            },
            companyId,
            undefined,
        );
        expect(employeeService.getAll).toHaveBeenCalledWith(companyId);
        expect(data.month).toBe("2026-10");
        expect(data.eventTypes).toEqual([
            "LEAVE",
            "SICK_LEAVE",
            "VACATION",
            "TIME_OFF",
            "MEETING",
            "ROOM_BOOKING",
        ]);
        expect(data.employees).toEqual([
            { id: "employee", fullName: "Employee", imageId: null, position: "HR" },
        ]);
    });

    it("forwards JWT accountId to eventService.getRange and defaults month when omitted", async () => {
        const actor = {
            userId: "550e8400-e29b-41d4-a716-446655440000",
            role: "WORKER" as const,
            companyId,
            exp: 2000000000,
        };
        vi.mocked(employeeService.getAll).mockResolvedValue([]);
        vi.mocked(eventService.getRange).mockResolvedValue([]);
        vi.mocked(roomsService.getAll).mockResolvedValue([]);
        vi.mocked(roomsService.getTagCatalog).mockResolvedValue({
            predefined: [],
            custom: [],
            all: [],
        });

        const data = await calendarPageService.getPageData({ timeZone: "Europe/Kyiv" }, actor);

        expect(data.month).toMatch(/^\d{4}-\d{2}$/);
        expect(eventService.getRange).toHaveBeenCalledWith(
            expect.objectContaining({ timeZone: "Europe/Kyiv", scope: "mine" }),
            companyId,
            { accountId: actor.userId, companyId },
        );
        expect(employeeService.getAll).toHaveBeenCalledWith(actor);
    });
});
