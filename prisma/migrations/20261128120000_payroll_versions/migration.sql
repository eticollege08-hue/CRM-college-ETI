-- Payroll periods become versioned like time types: an update deactivates the row and
-- creates a new one, so only active rows take part in the overlap rule.
-- working_hours/hourly_rate have no sensible backfill; the tables were created empty in
-- 20261127120000 and have no API yet, so existing rows get 0 and must be recalculated.
ALTER TABLE "employee_payroll"
    DROP COLUMN "payment_date",
    ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "working_hours" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "employee_payroll" ALTER COLUMN "working_hours" DROP DEFAULT;

ALTER TABLE "employee_payroll_entry" ADD COLUMN "hourly_rate" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "employee_payroll_entry" ALTER COLUMN "hourly_rate" DROP DEFAULT;

ALTER TABLE "payroll_entry_line" ALTER COLUMN "hourly_rate" SET DATA TYPE DECIMAL(14,4);

CREATE UNIQUE INDEX "payroll_entry_line_payroll_entry_id_time_type_id_key"
    ON "payroll_entry_line"("payroll_entry_id", "time_type_id");

-- Not modelled by Prisma. Half-open ranges let consecutive periods share a boundary.
-- Both statements fail if existing rows break the rules; fix such rows before deploying.
ALTER TABLE "employee_payroll"
    ADD CONSTRAINT "employee_payroll_period_check" CHECK ("period_end" > "period_start");

-- btree_gist is created by 20261127120000_time_entry_status_and_payroll.
ALTER TABLE "employee_payroll"
    ADD CONSTRAINT "employee_payroll_no_overlap"
    EXCLUDE USING gist ("company_id" WITH =, tstzrange("period_start", "period_end", '[)') WITH &&)
    WHERE ("is_active");
