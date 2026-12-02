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
    title: "  Sprint planning  ",
    startedAt: "2026-11-27T09:00:00+02:00",
    endedAt: "2026-11-27T10:00:00Z",
};

describe("time entry schemas", () => {
    it("parses timestamps with offsets into Date instants", () => {
        const parsed = timeEntryCreateSchema.parse(create);

        expect(parsed.startedAt.toISOString()).toBe("2026-11-27T07:00:00.000Z");
        expect(parsed.endedAt).toBeInstanceOf(Date);
    });

    it.each(["status", "approvedAt", "approvedById", "rejectionReason", "companyId"])(
        "rejects system-managed field %s on create",
        (field) => {
            expect(timeEntryCreateSchema.safeParse({ ...create, [field]: "x" }).success).toBe(
                false,
            );
        },
    );

    it("requires a title and trims title and description on create", () => {
        expect(timeEntryCreateSchema.safeParse({ ...create, title: undefined }).success).toBe(
            false,
        );
        expect(timeEntryCreateSchema.safeParse({ ...create, title: "   " }).success).toBe(false);
        expect(timeEntryCreateSchema.safeParse({ ...create, title: "x".repeat(201) }).success).toBe(
            false,
        );
        expect(
            timeEntryCreateSchema.parse({ ...create, description: "  Q1 goals " }),
        ).toMatchObject({ title: "Sprint planning", description: "Q1 goals" });
        expect(timeEntryCreateSchema.safeParse({ ...create, description: "" }).success).toBe(false);
    });

    it("lets update change title and clear the description", () => {
        const { startedAt, endedAt } = create;

        expect(
            timeEntryUpdateSchema.parse({ startedAt, endedAt, title: "Review", description: null }),
        ).toMatchObject({ title: "Review", description: null });
        expect(timeEntryUpdateSchema.safeParse({ startedAt, endedAt, title: "" }).success).toBe(
            false,
        );
    });

    it("requires a valid project on create", () => {
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: undefined }).success).toBe(
            false,
        );
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: null }).success).toBe(false);
        expect(timeEntryCreateSchema.safeParse({ ...create, projectId: "1" }).success).toBe(false);
    });

    it("allows changing the project on update but not clearing it", () => {
        const { startedAt, endedAt, projectId } = create;

        expect(timeEntryUpdateSchema.safeParse({ startedAt, endedAt, projectId }).success).toBe(
            true,
        );
        expect(timeEntryUpdateSchema.safeParse({ startedAt, endedAt }).success).toBe(true);
        expect(
            timeEntryUpdateSchema.safeParse({ startedAt, endedAt, projectId: null }).success,
        ).toBe(false);
    });

    it("allows interval, type, title and description on update, nothing else", () => {
        const { startedAt, endedAt } = create;

        expect(timeEntryUpdateSchema.safeParse({ startedAt, endedAt }).success).toBe(true);
        expect(
            timeEntryUpdateSchema.safeParse({ startedAt, endedAt, typeId: create.typeId }).success,
        ).toBe(true);
        expect(timeEntryUpdateSchema.safeParse({ startedAt, endedAt, typeId: "1" }).success).toBe(
            false,
        );
        expect(
            timeEntryUpdateSchema.safeParse({ startedAt, endedAt, employeeId: create.employeeId })
                .success,
        ).toBe(false);
        expect(
            timeEntryUpdateSchema.safeParse({ startedAt, endedAt, status: "DRAFT" }).success,
        ).toBe(false);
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

    it("validates list query and applies pagination defaults", () => {
        const parsed = timeEntryListSchema.parse({
            employeeId: create.employeeId,
            from: "2026-11-01T00:00:00Z",
            to: "2026-11-30T23:59:59Z",
        });

        expect(parsed).toMatchObject({ page: 1, limit: 25 });
        expect(timeEntryListSchema.safeParse({ employeeId: create.employeeId }).success).toBe(
            false,
        );
        expect(
            timeEntryListSchema.safeParse({ ...parsed, from: "yesterday", to: "today" }).success,
        ).toBe(false);
    });
});
