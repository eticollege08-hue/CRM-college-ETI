-- Hour types move to projects. employee_time_type stays as an unversioned company preset that the
-- frontend offers; time entries and payroll lines point to project types, which are created
-- through the API like any other data.

CREATE TABLE "project_time_type" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "project_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active_name" TEXT,

    CONSTRAINT "project_time_type_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_time_type_id_company_id_key" ON "project_time_type"("id", "company_id");
CREATE UNIQUE INDEX "project_time_type_id_project_id_company_id_key" ON "project_time_type"("id", "project_id", "company_id");
CREATE UNIQUE INDEX "project_time_type_project_id_active_name_key" ON "project_time_type"("project_id", "active_name");
CREATE INDEX "project_time_type_project_id_company_id_name_idx" ON "project_time_type"("project_id", "company_id", "name");
CREATE INDEX "project_time_type_company_id_idx" ON "project_time_type"("company_id");

ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing projects get only the types their logged hours already use (active ones stay active,
-- old versions become inactive), so those entries keep the multiplier they were recorded with.
-- Projects without hours start with no types.
INSERT INTO "project_time_type" ("project_id", "company_id", "name", "multiplier", "is_active", "active_name")
SELECT DISTINCT e."project_id", e."company_id", t."name", t."multiplier", t."is_active",
    CASE WHEN t."is_active" THEN lower(t."name") END
FROM "employee_time_entry" e
JOIN "employee_time_type" t ON t."id" = e."type_id" AND t."company_id" = e."company_id";

ALTER TABLE "payroll_entry_time" DROP CONSTRAINT "payroll_entry_time_time_type_id_company_id_fkey";
ALTER TABLE "employee_time_entry" DROP CONSTRAINT "employee_time_entry_type_id_company_id_fkey";

-- Counted payroll rows first: they find their entry by the old type id.
UPDATE "payroll_entry_time" pit
SET "time_type_id" = pt."id"
FROM "employee_time_entry" e, "employee_time_type" t, "project_time_type" pt
WHERE e."id" = pit."time_entry_id"
  AND t."id" = e."type_id" AND t."company_id" = e."company_id"
  AND pt."project_id" = e."project_id" AND pt."company_id" = e."company_id"
  AND pt."name" = t."name" AND pt."multiplier" = t."multiplier" AND pt."is_active" = t."is_active";

UPDATE "employee_time_entry" e
SET "type_id" = pt."id"
FROM "employee_time_type" t, "project_time_type" pt
WHERE t."id" = e."type_id" AND t."company_id" = e."company_id"
  AND pt."project_id" = e."project_id" AND pt."company_id" = e."company_id"
  AND pt."name" = t."name" AND pt."multiplier" = t."multiplier" AND pt."is_active" = t."is_active";

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "employee_time_entry" e
        WHERE NOT EXISTS (
            SELECT 1 FROM "project_time_type" pt
            WHERE pt."id" = e."type_id" AND pt."project_id" = e."project_id" AND pt."company_id" = e."company_id"
        )
    ) THEN
        RAISE EXCEPTION 'some time entries could not be moved to a type of their project';
    END IF;
END $$;

ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_type_id_project_id_company_id_fkey" FOREIGN KEY ("type_id", "project_id", "company_id") REFERENCES "project_time_type"("id", "project_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "project_time_type"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The company table is an unversioned preset now: old versions are no longer referenced.
DELETE FROM "employee_time_type" WHERE "is_active" = false;
UPDATE "employee_time_type" SET "active_name" = lower("name");

ALTER TABLE "employee_time_type" DROP COLUMN "is_active";
ALTER TABLE "employee_time_type" RENAME COLUMN "active_name" TO "name_key";
ALTER TABLE "employee_time_type" ALTER COLUMN "name_key" SET NOT NULL;
ALTER INDEX "employee_time_type_company_id_active_name_key" RENAME TO "employee_time_type_company_id_name_key_key";
