-- One table instead of two: each approved time entry counted in a payroll entry, with its own
-- hours, multiplier snapshot and amount. Per-type totals are grouped on read.
CREATE TABLE "payroll_entry_time" (
    "time_entry_id" TEXT NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "type_name" TEXT NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entry_time_pkey" PRIMARY KEY ("time_entry_id")
);

CREATE UNIQUE INDEX "payroll_entry_time_time_entry_id_company_id_key" ON "payroll_entry_time"("time_entry_id", "company_id");
CREATE INDEX "payroll_entry_time_payroll_entry_id_idx" ON "payroll_entry_time"("payroll_entry_id");
CREATE INDEX "payroll_entry_time_time_type_id_idx" ON "payroll_entry_time"("time_type_id");
CREATE INDEX "payroll_entry_time_company_id_idx" ON "payroll_entry_time"("company_id");

ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_time_entry_id_company_id_fkey" FOREIGN KEY ("time_entry_id", "company_id") REFERENCES "employee_time_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "employee_time_type"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every counted entry keeps its line's type snapshot and the entry's current rate.
INSERT INTO "payroll_entry_time"
    ("time_entry_id", "payroll_entry_id", "time_type_id", "company_id", "type_name", "multiplier", "hours", "amount")
SELECT
    lt."time_entry_id",
    l."payroll_entry_id",
    l."time_type_id",
    lt."company_id",
    l."type_name",
    l."multiplier",
    lt."hours",
    ROUND(lt."hours" * l."multiplier" * e."hourly_rate", 2)
FROM "payroll_entry_line_time" lt
JOIN "payroll_entry_line" l ON l."id" = lt."line_id" AND l."company_id" = lt."company_id"
JOIN "employee_payroll_entry" e ON e."id" = l."payroll_entry_id" AND e."company_id" = l."company_id";

DROP TABLE "payroll_entry_line_time";
DROP TABLE "payroll_entry_line";
