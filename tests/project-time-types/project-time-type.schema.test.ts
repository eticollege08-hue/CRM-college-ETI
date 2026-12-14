import { describe, expect, it } from "vitest";

import {
    projectParamsSchema,
    projectTimeTypeCreateSchema,
    projectTimeTypeMultiplierSchema,
    projectTimeTypeParamsSchema,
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

    it("creates from a company type with an optional multiplier of at most two decimals", () => {
        expect(projectTimeTypeCreateSchema.parse({ timeTypeId: UUID, multiplier: 1.25 })).toEqual({
            timeTypeId: UUID,
            multiplier: 1.25,
        });
        expect(projectTimeTypeCreateSchema.parse({ timeTypeId: UUID })).toEqual({
            timeTypeId: UUID,
        });
        expect(
            projectTimeTypeCreateSchema.safeParse({ timeTypeId: UUID, multiplier: 1.234 }).success,
        ).toBe(false);
        expect(projectTimeTypeCreateSchema.safeParse({ timeTypeId: "1" }).success).toBe(false);
        expect(projectTimeTypeCreateSchema.safeParse({ multiplier: 1 }).success).toBe(false);
    });

    it("takes no name: names come from the company type", () => {
        expect(
            projectTimeTypeCreateSchema.safeParse({ timeTypeId: UUID, name: "Work" }).success,
        ).toBe(false);
        expect(
            projectTimeTypeMultiplierSchema.safeParse({ multiplier: 2, name: "B" }).success,
        ).toBe(false);
    });

    it("requires a multiplier to version a type", () => {
        expect(projectTimeTypeMultiplierSchema.safeParse({}).success).toBe(false);
        expect(projectTimeTypeMultiplierSchema.safeParse({ multiplier: 2 }).success).toBe(true);
    });
});
