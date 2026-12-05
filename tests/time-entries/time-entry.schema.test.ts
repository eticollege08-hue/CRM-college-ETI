import { describe, expect, it } from "vitest";

import {
    timeEntryCreateSchema,
    timeEntryListSchema,
    timeEntryRejectSchema,
    timeEntryUpdateSchema,
} from "../../src/modules/time-entries/time-entry.schema.js";

const create = {
    employeeId: "22222222-2222-4222-8222-222222222222",
    typeId: "44444444-4444-4444-8444-444444444444",
    projectId: "66666666-6666-4666-8666-666666666666",
    workDate: "2026-11-27",
    minutes: 437,
};

describe("time entry schemas", () => {
    it("parses the work date as a calendar day and keeps minute precision", () => {
        const parsed = timeEntryCreateSchema.parse(create);

        expect(parsed.workDate.toISOString()).toBe("2026-11-27T00:00:00.000Z");
        expect(parsed.minutes).toBe(437);
    });

    it.each([0, -5, 1441, 7.5, "60"])("rejects %s minutes", (minutes) => {
        expect(timeEntryCreateSchema.safeParse({ ...create, minutes }).success).toBe(false);
    });

    it("accepts 1 and 1440 minutes", () => {
        expect(timeEntryCreateSchema.safeParse({ ...create, minutes: 1 }).success).toBe(true);
        expect(timeEntryCreateSchema.safeParse({ ...create, minutes: 1440 }).success).toBe(true);
    });

    it.each(["2026-11-27T09:00:00Z", "27.11.2026", "2026-02-30"])(
        "rejects work date %s",
        (workDate) => {
            expect(timeEntryCreateSchema.safeParse({ ...create, workDate }).success).toBe(false);
        },
    );

    it.each([
        "status",
        "approvedAt",
        "approvedById",
        "rejectionReason",
        "companyId",
        "startedAt",
        "endedAt",
        "title",
    ])("rejects field %s on create", (field) => {
        expect(timeEntryCreateSchema.safeParse({ ...create, [field]: "x" }).success).toBe(false);
    });

    it("requires a valid project on create", () => {
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: undefined }).success).toBe(
            false,
        );
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: null }).success).toBe(false);
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: "1" }).success).toBe(false);
    });

    it("allows any of day, minutes, type and project on update, nothing else", () => {
        expect(timeEntryUpdateSchema.safeParse({ minutes: 30 }).success).toBe(true);
        expect(timeEntryUpdateSchema.safeParse({ workDate: create.workDate }).success).toBe(true);
        expect(timeEntryUpdateSchema.safeParse({ typeId: create.typeId }).success).toBe(true);
        expect(timeEntryUpdateSchema.safeParse({ projectId: create.projectId }).success).toBe(true);
        expect(timeEntryUpdateSchema.safeParse({ projectId: null }).success).toBe(false);
        expect(
            timeEntryUpdateSchema.safeParse({ minutes: 30, employeeId: create.employeeId }).success,
        ).toBe(false);
        expect(timeEntryUpdateSchema.safeParse({ minutes: 30, status: "DRAFT" }).success).toBe(
            false,
        );
    });

    it("requires at least one field on update", () => {
        expect(timeEntryUpdateSchema.safeParse({}).success).toBe(false);
    });

    it("requires a non-empty rejection reason and no status", () => {
        expect(timeEntryRejectSchema.safeParse({}).success).toBe(false);
        expect(timeEntryRejectSchema.safeParse({ rejectionReason: "   " }).success).toBe(false);
        expect(
            timeEntryRejectSchema.safeParse({ rejectionReason: "Wrong", status: "DRAFT" }).success,
        ).toBe(false);
        expect(timeEntryRejectSchema.parse({ rejectionReason: " Wrong " })).toEqual({
            rejectionReason: "Wrong",
        });
    });

    it("validates list query by days and applies pagination defaults", () => {
        const parsed = timeEntryListSchema.parse({
            employeeId: create.employeeId,
            from: "2026-11-01",
            to: "2026-11-30",
        });

        expect(parsed).toMatchObject({ page: 1, limit: 25 });
        expect(parsed.to.toISOString()).toBe("2026-11-30T00:00:00.000Z");
        expect(timeEntryListSchema.safeParse({ employeeId: create.employeeId }).success).toBe(
            false,
        );
        expect(
            timeEntryListSchema.safeParse({
                employeeId: create.employeeId,
                from: "2026-11-01T00:00:00Z",
                to: "2026-11-30",
            }).success,
        ).toBe(false);
    });
});
