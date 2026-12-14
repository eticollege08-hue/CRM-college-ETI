import { describe, expect, it } from "vitest";

import {
    projectCreateSchema,
    projectDeleteSchema,
    projectUpdateSchema,
} from "../../src/modules/projects/projects.schema.js";

describe("project schemas", () => {
    it("requires a non-empty title and description when creating a project", () => {
        const validProject = {
            title: "CRM",
            description: "Internal CRM",
            ownerId: "550e8400-e29b-41d4-a716-446655440000",
            budget: "100",
            links: [],
            teamIds: [],
        };

        expect(projectCreateSchema.safeParse(validProject).success).toBe(true);
        expect(
            projectCreateSchema.safeParse({ ...validProject, description: undefined }).success,
        ).toBe(false);
        expect(projectCreateSchema.safeParse({ ...validProject, title: " " }).success).toBe(false);
    });

    it("accepts a partial update with at least one non-empty field", () => {
        expect(projectUpdateSchema.safeParse({ title: "Updated title" }).success).toBe(true);
        expect(projectUpdateSchema.safeParse({ isActive: false }).success).toBe(true);
        expect(projectUpdateSchema.safeParse({ description: "Updated description" }).success).toBe(
            true,
        );
        expect(projectUpdateSchema.safeParse({}).success).toBe(false);
        expect(projectUpdateSchema.safeParse({ description: " " }).success).toBe(false);
        expect(projectUpdateSchema.safeParse({ unexpected: "field" }).success).toBe(false);
    });

    it("defaults the project settings when creating", () => {
        const result = projectCreateSchema.parse({
            title: "CRM",
            description: "Internal CRM",
            ownerId: "550e8400-e29b-41d4-a716-446655440000",
            links: [],
            teamIds: [],
        });

        expect(result).toMatchObject({
            currency: "USD",
            billingType: "HOURLY",
            status: "ACTIVE",
            isPrivate: false,
        });
    });

    it("validates the project settings on update", () => {
        expect(
            projectUpdateSchema.parse({
                status: "ON_HOLD",
                billingType: "FIXED",
                currency: "UAH",
                isPrivate: true,
                clientName: "  Acme  ",
                clientContact: "",
            }),
        ).toEqual({
            status: "ON_HOLD",
            billingType: "FIXED",
            currency: "UAH",
            isPrivate: true,
            clientName: "Acme",
            clientContact: null,
        });
        expect(projectUpdateSchema.safeParse({ currency: "GBP" }).success).toBe(false);
        expect(projectUpdateSchema.safeParse({ status: "DONE" }).success).toBe(false);
        expect(projectUpdateSchema.safeParse({ clientName: "x".repeat(121) }).success).toBe(false);
    });

    it("rejects status together with the legacy isActive switch", () => {
        expect(projectUpdateSchema.safeParse({ status: "ACTIVE", isActive: true }).success).toBe(
            false,
        );
    });

    it("validates project deletion confirmation name", () => {
        const valid = projectDeleteSchema.safeParse({ confirmName: "CRM" });
        expect(valid.success).toBe(true);
        if (valid.success) {
            expect(valid.data.confirmName).toBe("CRM");
        }

        const trimmed = projectDeleteSchema.safeParse({ confirmName: "  CRM  " });
        expect(trimmed.success).toBe(true);
        if (trimmed.success) {
            expect(trimmed.data.confirmName).toBe("CRM");
        }

        expect(projectDeleteSchema.safeParse({ confirmName: "" }).success).toBe(false);
        expect(projectDeleteSchema.safeParse({ confirmName: "   " }).success).toBe(false);
        expect(projectDeleteSchema.safeParse({}).success).toBe(false);
        expect(projectDeleteSchema.safeParse({ confirmName: 123 }).success).toBe(false);
        expect(projectDeleteSchema.safeParse({ confirmName: null }).success).toBe(false);
        expect(projectDeleteSchema.safeParse({ confirmName: true }).success).toBe(false);
        expect(projectDeleteSchema.safeParse({ confirmName: "CRM", extra: true }).success).toBe(
            false,
        );
    });
});
