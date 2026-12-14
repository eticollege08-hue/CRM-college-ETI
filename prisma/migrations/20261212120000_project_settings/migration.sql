-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ProjectBillingType" AS ENUM ('HOURLY', 'MONTHLY', 'FIXED', 'NON_BILLABLE');

-- AlterTable
ALTER TABLE "projects"
    ADD COLUMN "currency" "Currency" NOT NULL DEFAULT 'USD',
    ADD COLUMN "billing_type" "ProjectBillingType" NOT NULL DEFAULT 'HOURLY',
    ADD COLUMN "status" "ProjectStatus" NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN "is_private" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "client_name" VARCHAR(120),
    ADD COLUMN "client_contact" VARCHAR(200);

-- Disabled projects were paused, not finished.
UPDATE "projects" SET "status" = 'ON_HOLD' WHERE "is_active" = false;

-- is_active stays the flag time logging reads; it must match the status.
ALTER TABLE "projects"
    ADD CONSTRAINT "projects_is_active_matches_status"
    CHECK ("is_active" = ("status" = 'ACTIVE'));
