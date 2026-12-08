import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { isTransactionConflict } from "#utils/transaction.util.js";

function knownError(code: string, meta?: Record<string, unknown>) {
    return new Prisma.PrismaClientKnownRequestError("failed", {
        code,
        clientVersion: "test",
        meta,
    });
}

describe("isTransactionConflict", () => {
    it("treats a Prisma write conflict as retryable", () => {
        expect(isTransactionConflict(knownError("P2034"))).toBe(true);
    });

    it("treats serialization failures and deadlocks from raw queries as retryable", () => {
        expect(isTransactionConflict(knownError("P2010", { code: "40001" }))).toBe(true);
        expect(isTransactionConflict(knownError("P2010", { code: "40P01" }))).toBe(true);
    });

    it("does not retry other raw query failures", () => {
        expect(isTransactionConflict(knownError("P2010", { code: "23505" }))).toBe(false);
        expect(isTransactionConflict(knownError("P2010"))).toBe(false);
    });

    it("does not retry other errors", () => {
        expect(isTransactionConflict(knownError("P2002"))).toBe(false);
        expect(isTransactionConflict(new Error("40001"))).toBe(false);
        expect(isTransactionConflict(null)).toBe(false);
    });
});
