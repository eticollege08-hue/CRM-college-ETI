-- Removes legacy employee and project-member columns and tables. IF EXISTS keeps the migration
-- safe on databases where an earlier migration already dropped them.

ALTER TABLE "project_members" DROP CONSTRAINT IF EXISTS "project_members_employee_id_fkey";
ALTER TABLE "project_members" DROP CONSTRAINT IF EXISTS "project_members_project_id_fkey";

DROP INDEX IF EXISTS "employees_email_key";

ALTER TABLE "employees"
    DROP COLUMN IF EXISTS "email",
    DROP COLUMN IF EXISTS "projects",
    DROP COLUMN IF EXISTS "salary";

DROP TABLE IF EXISTS "project_members";

ALTER TABLE "project_links" RENAME CONSTRAINT "project_links_project_company_fkey" TO "project_links_project_id_company_id_fkey";
ALTER TABLE "projects" RENAME CONSTRAINT "projects_owner_company_fkey" TO "projects_owner_id_company_id_fkey";
