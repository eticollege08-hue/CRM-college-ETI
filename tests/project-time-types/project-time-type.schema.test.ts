import { describe, expect, it } from "vitest";

import {
    projectParamsSchema,
    projectTimeTypeCreateSchema,
    projectTimeTypeMultiplierSchema,
    projectTimeTypeParamsSchema,
    projectTimeTypeRenameSchema,
} from "../../src/modules/project-time-types/project-time-type.schema.js";

const UUID = "11111111-1111-4111-8111-111111111111";

describe("project time type schemas", () => {
    it("validates the project and type ids", () => {
        expect(projectParamsSchema.safeParse({ projectId: UUID }).success).toBe(true);
        expect(projectParamsSchema.safeParse({ projectId: "1" }).success).toBe(false);
        expect(projectTimeTypeParamsSchema.safeParse({ projectId: UUID, id: UUID }).success).toBe(
            true,
        );
        expect(projectTimeTypeParamsSchema.safeParse({ projectId: UUID }).success).toBe(false);
    });

    it("creates with a name and a multiplier of at most two decimals", () => {
        expect(projectTimeTypeCreateSchema.parse({ name: " Work ", multiplier: 1.25 })).toEqual({
            name: "Work",
            multiplier: 1.25,
        });
        expect(
            projectTimeTypeCreateSchema.safeParse({ name: "A", multiplier: 1.234 }).success,
        ).toBe(false);
        expect(projectTimeTypeCreateSchema.safeParse({ name: "A" }).success).toBe(false);
    });

    it("renames with a name only", () => {
        expect(projectTimeTypeRenameSchema.safeParse({ name: "A" }).success).toBe(true);
        expect(projectTimeTypeRenameSchema.safeParse({ name: "A", multiplier: 1 }).success).toBe(
            false,
        );
        expect(projectTimeTypeRenameSchema.safeParse({ name: "  " }).success).toBe(false);
    });

    it("requires a multiplier to version a type and allows a new name", () => {
        expect(projectTimeTypeMultiplierSchema.safeParse({ name: "A" }).success).toBe(false);
        expect(projectTimeTypeMultiplierSchema.safeParse({ multiplier: 2 }).success).toBe(true);
        expect(
            projectTimeTypeMultiplierSchema.safeParse({ multiplier: 2, name: "B" }).success,
        ).toBe(true);
    });
});
