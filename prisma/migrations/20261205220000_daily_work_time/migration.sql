-- Time entries become daily: one row per employee, day, project and type with minutes worked,
-- instead of start/end instants. Existing intervals keep their Europe/Kyiv start day.

ALTER TABLE "employee_time_entry"
    ADD COLUMN "work_date" DATE,
    ADD COLUMN "minutes" INTEGER;

UPDATE "employee_time_entry"
SET "work_date" = ("started_at" AT TIME ZONE 'Europe/Kyiv')::date,
    "minutes" = ROUND(EXTRACT(EPOCH FROM ("ended_at" - "started_at")) / 60)::integer;

ALTER TABLE "payroll_entry_time" ADD COLUMN "minutes" INTEGER;
UPDATE "payroll_entry_time" SET "minutes" = ROUND("hours" * 60)::integer;

-- Not rejected intervals of the same day, project and type merge into the earliest one. Only
-- groups with one status can merge; anything else needs a manual decision first.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "employee_time_entry"
        WHERE "status" <> 'REJECTED'
        GROUP BY "employee_id", "work_date", "project_id", "type_id"
        HAVING COUNT(DISTINCT "status") > 1
    ) THEN
        RAISE EXCEPTION 'Time entries of one day, project and type have different statuses; resolve them before migrating';
    END IF;
END $$;

CREATE TEMP TABLE "time_entry_merge" AS
SELECT "id", "keep_id"
FROM (
    SELECT "id",
           first_value("id") OVER (
               PARTITION BY "employee_id", "work_date", "project_id", "type_id"
               ORDER BY "created_at", "id"
           ) AS "keep_id"
    FROM "employee_time_entry"
    WHERE "status" <> 'REJECTED'
) "grouped"
WHERE "id" <> "keep_id";

-- Counted time of merged rows must land on the kept row's payroll entry.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "time_entry_merge" m
        JOIN "payroll_entry_time" t ON t."time_entry_id" = m."id"
        LEFT JOIN "payroll_entry_time" k ON k."time_entry_id" = m."keep_id"
        WHERE k."time_entry_id" IS NULL OR k."payroll_entry_id" <> t."payroll_entry_id"
    ) THEN
        RAISE EXCEPTION 'Merged time entries are counted in different payroll entries; resolve them before migrating';
    END IF;
END $$;

UPDATE "payroll_entry_time" k
SET "minutes" = k."minutes" + s."minutes",
    "amount" = k."amount" + s."amount"
FROM (
    SELECT m."keep_id", SUM(t."minutes") AS "minutes", SUM(t."amount") AS "amount"
    FROM "time_entry_merge" m
    JOIN "payroll_entry_time" t ON t."time_entry_id" = m."id"
    GROUP BY m."keep_id"
) s
WHERE k."time_entry_id" = s."keep_id";

DELETE FROM "payroll_entry_time" WHERE "time_entry_id" IN (SELECT "id" FROM "time_entry_merge");

UPDATE "employee_time_entry" e
SET "minutes" = e."minutes" + s."minutes"
FROM (
    SELECT m."keep_id", SUM(t."minutes") AS "minutes"
    FROM "time_entry_merge" m
    JOIN "employee_time_entry" t ON t."id" = m."id"
    GROUP BY m."keep_id"
) s
WHERE e."id" = s."keep_id";

DELETE FROM "employee_time_entry" WHERE "id" IN (SELECT "id" FROM "time_entry_merge");

DROP TABLE "time_entry_merge";

ALTER TABLE "employee_time_entry"
    DROP CONSTRAINT "employee_time_entry_no_overlap",
    DROP CONSTRAINT "employee_time_entry_interval_check";

-- DropIndex
DROP INDEX "employee_time_entry_employee_id_started_at_idx";

-- AlterTable
ALTER TABLE "employee_time_entry"
    DROP COLUMN "started_at",
    DROP COLUMN "ended_at",
    ALTER COLUMN "work_date" SET NOT NULL,
    ALTER COLUMN "minutes" SET NOT NULL;

ALTER TABLE "payroll_entry_time"
    DROP COLUMN "hours",
    ALTER COLUMN "minutes" SET NOT NULL;

-- CreateIndex
CREATE INDEX "employee_time_entry_employee_id_work_date_idx" ON "employee_time_entry"("employee_id", "work_date");

-- Not modelled by Prisma. A day has at most 24 h; the daily total across rows is checked by the
-- service inside a Serializable transaction. Fails if a migrated interval was longer than a day.
ALTER TABLE "employee_time_entry"
    ADD CONSTRAINT "employee_time_entry_minutes_check" CHECK ("minutes" BETWEEN 1 AND 1440);

ALTER TABLE "payroll_entry_time"
    ADD CONSTRAINT "payroll_entry_time_minutes_check" CHECK ("minutes" > 0);

-- One not rejected row per employee, day, project and type; a rejected row may be edited back
-- to DRAFT only if no other row took its place.
CREATE UNIQUE INDEX "employee_time_entry_daily_unique"
    ON "employee_time_entry" ("employee_id", "work_date", "project_id", "type_id")
    WHERE "status" <> 'REJECTED';
