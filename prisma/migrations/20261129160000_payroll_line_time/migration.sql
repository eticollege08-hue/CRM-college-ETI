-- Records which approved time entry is counted in which payroll line.
CREATE TABLE "payroll_entry_line_time" (
    "time_entry_id" TEXT NOT NULL,
    "line_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entry_line_time_pkey" PRIMARY KEY ("time_entry_id")
);

CREATE UNIQUE INDEX "employee_time_entry_id_company_id_key" ON "employee_time_entry"("id", "company_id");
CREATE UNIQUE INDEX "payroll_entry_line_id_company_id_key" ON "payroll_entry_line"("id", "company_id");
CREATE UNIQUE INDEX "payroll_entry_line_time_time_entry_id_company_id_key" ON "payroll_entry_line_time"("time_entry_id", "company_id");
CREATE INDEX "payroll_entry_line_time_line_id_idx" ON "payroll_entry_line_time"("line_id");
CREATE INDEX "payroll_entry_line_time_company_id_idx" ON "payroll_entry_line_time"("company_id");

ALTER TABLE "payroll_entry_line_time" ADD CONSTRAINT "payroll_entry_line_time_time_entry_id_company_id_fkey" FOREIGN KEY ("time_entry_id", "company_id") REFERENCES "employee_time_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_line_time" ADD CONSTRAINT "payroll_entry_line_time_line_id_company_id_fkey" FOREIGN KEY ("line_id", "company_id") REFERENCES "payroll_entry_line"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_line_time" ADD CONSTRAINT "payroll_entry_line_time_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: an approved entry already counted sits in the line of its type, in its employee's
-- entry of the active payroll covering startedAt. Entries without such a line stay unlinked
-- and are picked up when a payroll for their period is created.
INSERT INTO "payroll_entry_line_time" ("time_entry_id", "line_id", "company_id", "hours")
SELECT
    te."id",
    l."id",
    te."company_id",
    ROUND((EXTRACT(EPOCH FROM (te."ended_at" - te."started_at")) / 3600)::numeric, 2)
FROM "employee_time_entry" te
JOIN "employee_payroll" p
    ON p."company_id" = te."company_id"
   AND p."is_active"
   AND te."started_at" >= p."period_start"
   AND te."started_at" < p."period_end"
JOIN "employee_payroll_entry" e
    ON e."payroll_id" = p."id"
   AND e."employee_id" = te."employee_id"
   AND e."company_id" = te."company_id"
JOIN "payroll_entry_line" l
    ON l."payroll_entry_id" = e."id"
   AND l."time_type_id" = te."type_id"
   AND l."company_id" = te."company_id"
WHERE te."status" = 'APPROVED';
