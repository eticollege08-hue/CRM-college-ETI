-- Company hour types become a catalogue of WORK and LEAVE types (time_types) with a stable
-- code_name; the WORK default multiplier moves to work_time_policies. Project types keep their
-- versioned multiplier but take the name from the company type they point to.
-- Ids of the old company preset are kept. Project types are matched to company types by name;
-- a name the company does not have becomes a new WORK type. Project types matched to a LEAVE type
-- are deactivated (projects take WORK types only) and stay as history for logged hours.

CREATE TYPE "TimeTypeCategory" AS ENUM ('WORK', 'LEAVE');

CREATE TABLE "time_types" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "type" "TimeTypeCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "code_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "time_types_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "time_types_company_id_type_idx" ON "time_types"("company_id", "type");
CREATE UNIQUE INDEX "time_types_id_company_id_key" ON "time_types"("id", "company_id");
CREATE UNIQUE INDEX "time_types_id_company_id_type_key" ON "time_types"("id", "company_id", "type");
CREATE UNIQUE INDEX "time_types_company_id_code_name_key" ON "time_types"("company_id", "code_name");
CREATE UNIQUE INDEX "time_types_company_id_name_key_key" ON "time_types"("company_id", "name_key");

ALTER TABLE "time_types" ADD CONSTRAINT "time_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "work_time_policies" (
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'WORK',
    "default_multiplier" DECIMAL(5,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_time_policies_pkey" PRIMARY KEY ("time_type_id"),
    -- With the composite foreign key below, only a WORK type can have a policy.
    CONSTRAINT "work_time_policies_work_only" CHECK ("time_type_category" = 'WORK'),
    CONSTRAINT "work_time_policies_default_multiplier_range" CHECK ("default_multiplier" >= 0)
);

CREATE INDEX "work_time_policies_company_id_idx" ON "work_time_policies"("company_id");
CREATE UNIQUE INDEX "work_time_policies_time_type_id_company_id_time_type_catego_key" ON "work_time_policies"("time_type_id", "company_id", "time_type_category");

ALTER TABLE "work_time_policies" ADD CONSTRAINT "work_time_policies_time_type_id_company_id_time_type_categ_fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "work_time_policies" ADD CONSTRAINT "work_time_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same normalisation as the seed: lower-case, every run of other characters becomes "_".
CREATE FUNCTION pg_temp.time_type_code(name TEXT) RETURNS TEXT AS $$
    SELECT COALESCE(NULLIF(trim(both '_' from regexp_replace(lower(name), '[^a-z0-9]+', '_', 'g')), ''), 'type');
$$ LANGUAGE SQL IMMUTABLE;

-- 1. The old company preset, ids kept. Leave-like names become LEAVE; the public holiday is not
-- leave, so it is kept only as an inactive type.
INSERT INTO "time_types" ("id", "company_id", "type", "name", "name_key", "code_name", "is_active", "created_at", "updated_at")
SELECT
    t."id",
    t."company_id",
    CASE WHEN t."name_key" IN (
        'paid time off', 'unpaid leave', 'paid sick leave', 'unpaid sick leave',
        'personal leave', 'paid day off', 'unpaid day off', 'paid public holiday'
    ) THEN 'LEAVE'::"TimeTypeCategory" ELSE 'WORK'::"TimeTypeCategory" END,
    t."name",
    t."name_key",
    CASE WHEN row_number() OVER (PARTITION BY t."company_id", pg_temp.time_type_code(t."name") ORDER BY t."created_at", t."id") = 1
        THEN pg_temp.time_type_code(t."name")
        ELSE pg_temp.time_type_code(t."name") || '_' || left(md5(t."id"), 6)
    END,
    t."name_key" <> 'paid public holiday',
    t."created_at",
    CURRENT_TIMESTAMP
FROM "employee_time_type" t;

INSERT INTO "work_time_policies" ("time_type_id", "company_id", "default_multiplier", "updated_at")
SELECT t."id", t."company_id", t."multiplier", CURRENT_TIMESTAMP
FROM "employee_time_type" t
JOIN "time_types" tt ON tt."id" = t."id" AND tt."type" = 'WORK';

-- 2. Project type names the company preset does not have become new WORK types; their default
-- multiplier is the one of the latest version.
WITH missing AS (
    SELECT
        pt."company_id",
        lower(pt."name") AS "name_key",
        (array_agg(pt."name" ORDER BY pt."is_active" DESC, pt."created_at" DESC))[1] AS "name",
        (array_agg(pt."multiplier" ORDER BY pt."is_active" DESC, pt."created_at" DESC))[1] AS "multiplier"
    FROM "project_time_type" pt
    WHERE NOT EXISTS (
        SELECT 1 FROM "time_types" tt
        WHERE tt."company_id" = pt."company_id" AND tt."name_key" = lower(pt."name")
    )
    GROUP BY pt."company_id", lower(pt."name")
),
coded AS (
    SELECT
        m.*,
        gen_random_uuid()::TEXT AS "id",
        CASE WHEN row_number() OVER (PARTITION BY m."company_id", pg_temp.time_type_code(m."name") ORDER BY m."name_key") = 1
            AND NOT EXISTS (
                SELECT 1 FROM "time_types" tt
                WHERE tt."company_id" = m."company_id" AND tt."code_name" = pg_temp.time_type_code(m."name")
            )
            THEN pg_temp.time_type_code(m."name")
            ELSE pg_temp.time_type_code(m."name") || '_' || left(md5(m."company_id" || m."name_key"), 6)
        END AS "code_name"
    FROM missing m
),
created AS (
    INSERT INTO "time_types" ("id", "company_id", "type", "name", "name_key", "code_name", "updated_at")
    SELECT c."id", c."company_id", 'WORK', c."name", c."name_key", c."code_name", CURRENT_TIMESTAMP
    FROM coded c
    RETURNING "id"
)
INSERT INTO "work_time_policies" ("time_type_id", "company_id", "default_multiplier", "updated_at")
SELECT c."id", c."company_id", c."multiplier", CURRENT_TIMESTAMP
FROM coded c
JOIN created ON created."id" = c."id";

-- 3. Project types point to company types and lose their own name.
ALTER TABLE "project_time_type" ADD COLUMN "time_type_id" TEXT,
ADD COLUMN "active_time_type_id" TEXT;

UPDATE "project_time_type" pt
SET "time_type_id" = tt."id"
FROM "time_types" tt
WHERE tt."company_id" = pt."company_id" AND tt."name_key" = lower(pt."name");

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "project_time_type" WHERE "time_type_id" IS NULL) THEN
        RAISE EXCEPTION 'project_time_type rows without a company time type';
    END IF;
END $$;

UPDATE "project_time_type" pt
SET "is_active" = false
FROM "time_types" tt
WHERE tt."id" = pt."time_type_id" AND tt."type" = 'LEAVE';

-- Active names were unique per project, so each active version maps to a different company type.
UPDATE "project_time_type" SET "active_time_type_id" = CASE WHEN "is_active" THEN "time_type_id" END;

DROP INDEX "project_time_type_project_id_company_id_name_idx";
DROP INDEX "project_time_type_project_id_active_name_key";

ALTER TABLE "project_time_type" ALTER COLUMN "time_type_id" SET NOT NULL,
DROP COLUMN "active_name",
DROP COLUMN "name";

CREATE INDEX "project_time_type_time_type_id_company_id_idx" ON "project_time_type"("time_type_id", "company_id");
CREATE UNIQUE INDEX "project_time_type_project_id_active_time_type_id_key" ON "project_time_type"("project_id", "active_time_type_id");

ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "time_types"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An active version always carries its own type id; an inactive one never does.
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_active_time_type_id_check" CHECK (
    ("is_active" AND "active_time_type_id" = "time_type_id")
    OR (NOT "is_active" AND "active_time_type_id" IS NULL)
);

-- 4. The old preset is fully copied.
ALTER TABLE "employee_time_type" DROP CONSTRAINT "employee_time_type_company_id_fkey";
DROP TABLE "employee_time_type";
