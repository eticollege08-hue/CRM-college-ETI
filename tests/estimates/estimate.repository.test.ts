import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/config/prisma.config.js", () => ({ default: {} }));

const { EstimateRepository } = await import("../../src/modules/estimates/estimate.repository.js");

import type { PrismaClient } from "@prisma/client";

const companyId = "550e8400-e29b-41d4-a716-4466554400c1";
const projectId = "550e8400-e29b-41d4-a716-4466554400a1";
const estimateId = "550e8400-e29b-41d4-a716-446655440000";

function setup() {
    const projectEstimate = {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const repository = new EstimateRepository({ projectEstimate } as unknown as PrismaClient);
    return { repository, projectEstimate };
}

describe("EstimateRepository.setProjectStatus", () => {
    it("disables the estimate only in the given project", async () => {
        const { repository, projectEstimate } = setup();

        await repository.setProjectStatus(projectId, estimateId, companyId, false);

        expect(projectEstimate.deleteMany).toHaveBeenCalledExactlyOnceWith({
            where: { projectId, estimateId, companyId },
        });
        expect(projectEstimate.createMany).not.toHaveBeenCalled();
    });

    it("enables the estimate only in the given project and tolerates repeats", async () => {
        const { repository, projectEstimate } = setup();

        await repository.setProjectStatus(projectId, estimateId, companyId, true);

        expect(projectEstimate.createMany).toHaveBeenCalledExactlyOnceWith({
            data: [{ projectId, estimateId, companyId }],
            skipDuplicates: true,
        });
        expect(projectEstimate.deleteMany).not.toHaveBeenCalled();
    });
});
