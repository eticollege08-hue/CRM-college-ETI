import { describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
    userAccount: { findUnique: vi.fn() },
    company: { findMany: vi.fn() },
}));

vi.mock("#config/prisma.config.js", () => ({ default: prisma }));

import { reviewerOf, seedDemoData } from "../../src/scripts/demo-seed.script.js";

type Person = Parameters<typeof reviewerOf>[0];

function person(id: string, role: Person["actor"]["role"], managerId: string | null = null) {
    return { id, managerId, actor: { userId: id, role, companyId: "company" } } as Person;
}

describe("demo seed", () => {
    it("refuses to run outside development", async () => {
        vi.stubEnv("NODE_ENV", "production");

        await expect(seedDemoData()).rejects.toThrow("NODE_ENV=development");
        expect(prisma.userAccount.findUnique).not.toHaveBeenCalled();
        vi.unstubAllEnvs();
    });

    it("changes nothing when the demo data already exists", async () => {
        vi.stubEnv("NODE_ENV", "development");
        vi.stubEnv("GOOGLE_CALENDAR_ENABLED", "true");
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        prisma.userAccount.findUnique.mockResolvedValue({ id: "demo" });

        await seedDemoData();

        expect(prisma.company.findMany).not.toHaveBeenCalled();
        // Demo data must never reach a real calendar.
        expect(process.env.GOOGLE_CALENDAR_ENABLED).toBe("false");
        vi.unstubAllEnvs();
    });

    it("picks a reviewer the work day rules allow", () => {
        const owner = person("owner", "OWNER");
        const manager = person("manager", "MANAGER", "owner");
        const worker = person("worker", "WORKER", "manager");
        const orphan = person("orphan", "WORKER");
        const people = [owner, manager, worker, orphan];

        expect(reviewerOf(manager, people)).toBe(manager);
        expect(reviewerOf(worker, people)).toBe(manager);
        expect(reviewerOf(orphan, people)).toBe(owner);
        expect(() => reviewerOf(owner, [owner])).toThrow("No reviewer");
    });
});
