-- Existing entries have no title; they get a placeholder that users can edit.
ALTER TABLE "employee_time_entry"
    ADD COLUMN "title" VARCHAR(200) NOT NULL DEFAULT 'Untitled',
    ADD COLUMN "description" VARCHAR(4000);
ALTER TABLE "employee_time_entry" ALTER COLUMN "title" DROP DEFAULT;
