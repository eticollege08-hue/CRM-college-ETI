-- Only active rows carry active_name; NULLs are distinct, so inactive versions never conflict.
ALTER TABLE "employee_hours_type" ADD COLUMN "active_name" TEXT;

UPDATE "employee_hours_type" SET "active_name" = lower("name") WHERE "is_active" = true;

CREATE UNIQUE INDEX "employee_hours_type_company_id_active_name_key" ON "employee_hours_type"("company_id", "active_name");
