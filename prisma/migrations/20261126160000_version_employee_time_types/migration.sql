-- Multiplier changes create a new row with the same name, so the name stays unique only among active rows.
DROP INDEX "employee_hours_type_company_id_name_key";

ALTER TABLE "employee_hours_type" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "employee_hours_type_company_id_name_idx" ON "employee_hours_type"("company_id", "name");
