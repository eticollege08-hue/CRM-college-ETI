import { Prisma } from "@prisma/client";

// SQLSTATEs of a transaction that lost a race: serialization failure and deadlock.
const RETRYABLE_SQLSTATES = new Set(["40001", "40P01"]);

// A Serializable transaction that lost a race and may simply be retried. Prisma reports it as
// P2034, but when a raw query (FOR SHARE / FOR UPDATE row locks) hits it, it comes back as P2010
// with the SQLSTATE in meta.
export function isTransactionConflict(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (error.code === "P2034") return true;
    if (error.code !== "P2010") return false;

    const code: unknown = error.meta?.code;
    return typeof code === "string" && RETRYABLE_SQLSTATES.has(code);
}
