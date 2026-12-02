-- Every time entry must belong to a project. There is no project to guess for entries created
-- before this rule, so the migration stops with a clear message instead of inventing one.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "employee_time_entry" WHERE "project_id" IS NULL) THEN
        RAISE EXCEPTION 'employee_time_entry has rows without project_id; assign a project to them before applying this migration';
    END IF;
END $$;

ALTER TABLE "employee_time_entry" ALTER COLUMN "project_id" SET NOT NULL;
