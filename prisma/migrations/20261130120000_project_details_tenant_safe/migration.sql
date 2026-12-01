-- Restores project columns and links that an earlier migration may have dropped, then applies
-- tenant-safe constraints. Every statement is idempotent so the migration works both on a fresh
-- database and on one where the earlier migration already ran.

ALTER TABLE "projects"
    ADD COLUMN IF NOT EXISTS "owner_id" TEXT,
    ADD COLUMN IF NOT EXISTS "budget" DECIMAL(12, 2),
    ADD COLUMN IF NOT EXISTS "deadline" DATE;

CREATE INDEX IF NOT EXISTS "projects_owner_id_idx" ON "projects"("owner_id");

ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_owner_id_fkey";
ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_owner_company_fkey";
ALTER TABLE "projects"
    ADD CONSTRAINT "projects_owner_company_fkey"
    FOREIGN KEY ("owner_id", "company_id")
    REFERENCES "employees"("id", "company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "project_links" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "project_id" TEXT NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "project_links_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "project_links_project_id_sort_order_idx"
    ON "project_links"("project_id", "sort_order");

ALTER TABLE "project_links" DROP CONSTRAINT IF EXISTS "project_links_project_id_fkey";
ALTER TABLE "project_links" ADD COLUMN IF NOT EXISTS "company_id" TEXT;

-- Links without a company cannot be attributed to a tenant, so they are removed before the
-- column becomes NOT NULL.
DELETE FROM "project_links" WHERE "company_id" IS NULL;

ALTER TABLE "project_links" ALTER COLUMN "company_id" SET NOT NULL;

ALTER TABLE "project_links" DROP CONSTRAINT IF EXISTS "project_links_project_company_fkey";
ALTER TABLE "project_links"
    ADD CONSTRAINT "project_links_project_company_fkey"
    FOREIGN KEY ("project_id", "company_id")
    REFERENCES "projects"("id", "company_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "project_links" DROP CONSTRAINT IF EXISTS "project_links_company_id_fkey";
ALTER TABLE "project_links"
    ADD CONSTRAINT "project_links_company_id_fkey"
    FOREIGN KEY ("company_id")
    REFERENCES "companies"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS "project_links_id_company_id_key"
    ON "project_links"("id", "company_id");
DROP INDEX IF EXISTS "project_links_project_id_sort_order_idx";
CREATE INDEX IF NOT EXISTS "project_links_project_id_company_id_sort_order_idx"
    ON "project_links"("project_id", "company_id", "sort_order");
