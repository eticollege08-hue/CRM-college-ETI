ALTER TABLE "projects"
    DROP CONSTRAINT "projects_owner_id_fkey";

ALTER TABLE "projects"
    ADD CONSTRAINT "projects_owner_company_fkey"
    FOREIGN KEY ("owner_id", "company_id")
    REFERENCES "employees"("id", "company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "project_links"
    ADD COLUMN "company_id" TEXT;

UPDATE "project_links" AS links
SET "company_id" = projects."company_id"
FROM "projects"
WHERE links."project_id" = projects."id";

ALTER TABLE "project_links"
    ALTER COLUMN "company_id" SET NOT NULL,
    DROP CONSTRAINT "project_links_project_id_fkey";

ALTER TABLE "project_links"
    ADD CONSTRAINT "project_links_project_company_fkey"
    FOREIGN KEY ("project_id", "company_id")
    REFERENCES "projects"("id", "company_id")
    ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "project_links_company_id_fkey"
    FOREIGN KEY ("company_id")
    REFERENCES "companies"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "project_links_id_company_id_key"
    ON "project_links"("id", "company_id");
DROP INDEX "project_links_project_id_sort_order_idx";
CREATE INDEX "project_links_project_id_company_id_sort_order_idx"
    ON "project_links"("project_id", "company_id", "sort_order");
