-- A time entry may optionally belong to a project of the same company.
ALTER TABLE "employee_time_entry" ADD COLUMN "project_id" TEXT;

CREATE INDEX "employee_time_entry_project_id_company_id_idx" ON "employee_time_entry"("project_id", "company_id");

-- MATCH SIMPLE: the key is not checked while project_id is NULL.
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
