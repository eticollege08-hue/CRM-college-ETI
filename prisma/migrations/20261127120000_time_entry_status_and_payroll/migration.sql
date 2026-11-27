-- Brings the database in line with the finance schema: hour tables are renamed in place
-- (existing rows are kept), time entries become tenant-scoped and get an approval status,
-- and payroll/adjustment tables are created.

-- CreateEnum
CREATE TYPE "TimeEntryStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FinancialAdjustmentType" AS ENUM ('BONUS', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'PAID', 'REJECTED');

-- employee_hours_type -> employee_time_type
ALTER TABLE "employee_hours" DROP CONSTRAINT "employee_hours_type_id_fkey";
ALTER TABLE "employee_hours" DROP CONSTRAINT "employee_hours_employee_id_fkey";

ALTER TABLE "employee_hours_type" RENAME TO "employee_time_type";
ALTER TABLE "employee_time_type" RENAME CONSTRAINT "employee_hours_type_pkey" TO "employee_time_type_pkey";
ALTER TABLE "employee_time_type" RENAME CONSTRAINT "employee_hours_type_company_id_fkey" TO "employee_time_type_company_id_fkey";
ALTER INDEX "employee_hours_type_company_id_name_idx" RENAME TO "employee_time_type_company_id_name_idx";
ALTER INDEX "employee_hours_type_company_id_active_name_key" RENAME TO "employee_time_type_company_id_active_name_key";
DROP INDEX "employee_hours_type_company_id_idx";

CREATE UNIQUE INDEX "employee_time_type_id_company_id_key" ON "employee_time_type"("id", "company_id");

-- employee_hours -> employee_time_entry
ALTER TABLE "employee_hours" RENAME TO "employee_time_entry";
ALTER TABLE "employee_time_entry" RENAME CONSTRAINT "employee_hours_pkey" TO "employee_time_entry_pkey";
ALTER INDEX "employee_hours_employee_id_started_at_idx" RENAME TO "employee_time_entry_employee_id_started_at_idx";

ALTER TABLE "employee_time_entry" ADD COLUMN "company_id" TEXT;
UPDATE "employee_time_entry" AS e
SET "company_id" = emp."company_id"
FROM "employees" AS emp
WHERE emp."id" = e."employee_id";
ALTER TABLE "employee_time_entry" ALTER COLUMN "company_id" SET NOT NULL;

-- Prisma wrote these as UTC wall-clock values without a zone.
ALTER TABLE "employee_time_entry"
    ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
    ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

-- Existing rows receive DRAFT through the default.
ALTER TABLE "employee_time_entry"
    ADD COLUMN "status" "TimeEntryStatus" NOT NULL DEFAULT 'DRAFT',
    ADD COLUMN "rejection_reason" TEXT,
    ADD COLUMN "approved_at" TIMESTAMPTZ(3),
    ADD COLUMN "approved_by_id" TEXT;

CREATE INDEX "employee_time_entry_company_id_status_idx" ON "employee_time_entry"("company_id", "status");
CREATE INDEX "employee_time_entry_company_id_idx" ON "employee_time_entry"("company_id");

ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_type_id_company_id_fkey" FOREIGN KEY ("type_id", "company_id") REFERENCES "employee_time_type"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not modelled by Prisma. The exclusion constraint is the concurrency-safe overlap guard:
-- half-open ranges let adjacent entries (09:00-10:00, 10:00-11:00) coexist.
-- Both statements fail if existing rows already break the rules; fix such rows before deploying.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "employee_time_entry"
    ADD CONSTRAINT "employee_time_entry_interval_check" CHECK ("ended_at" > "started_at");

ALTER TABLE "employee_time_entry"
    ADD CONSTRAINT "employee_time_entry_no_overlap"
    EXCLUDE USING gist ("employee_id" WITH =, tstzrange("started_at", "ended_at", '[)') WITH &&);

-- CreateTable
CREATE TABLE "employee_financial_adjustment" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "employee_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "type" "FinancialAdjustmentType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "reason" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_financial_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_payroll" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "payment_date" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_payroll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_payroll_entry" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "employee_id" TEXT NOT NULL,
    "payroll_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_payroll_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_entry_line" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "payroll_entry_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "type_name" TEXT NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "hourly_rate" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "payroll_entry_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_entry_adjustment" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "adjustment_id" TEXT NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,

    CONSTRAINT "payroll_entry_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_payment" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "payroll_entry_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'DRAFT',
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_financial_adjustment_employee_id_idx" ON "employee_financial_adjustment"("employee_id");
CREATE INDEX "employee_financial_adjustment_company_id_idx" ON "employee_financial_adjustment"("company_id");
CREATE UNIQUE INDEX "employee_financial_adjustment_id_company_id_key" ON "employee_financial_adjustment"("id", "company_id");
CREATE INDEX "employee_payroll_company_id_period_start_period_end_idx" ON "employee_payroll"("company_id", "period_start", "period_end");
CREATE UNIQUE INDEX "employee_payroll_id_company_id_key" ON "employee_payroll"("id", "company_id");
CREATE INDEX "employee_payroll_entry_payroll_id_idx" ON "employee_payroll_entry"("payroll_id");
CREATE INDEX "employee_payroll_entry_employee_id_idx" ON "employee_payroll_entry"("employee_id");
CREATE INDEX "employee_payroll_entry_company_id_idx" ON "employee_payroll_entry"("company_id");
CREATE UNIQUE INDEX "employee_payroll_entry_id_company_id_key" ON "employee_payroll_entry"("id", "company_id");
CREATE UNIQUE INDEX "employee_payroll_entry_employee_id_payroll_id_key" ON "employee_payroll_entry"("employee_id", "payroll_id");
CREATE INDEX "payroll_entry_line_payroll_entry_id_idx" ON "payroll_entry_line"("payroll_entry_id");
CREATE INDEX "payroll_entry_line_time_type_id_idx" ON "payroll_entry_line"("time_type_id");
CREATE INDEX "payroll_entry_line_company_id_idx" ON "payroll_entry_line"("company_id");
CREATE UNIQUE INDEX "payroll_entry_adjustment_adjustment_id_key" ON "payroll_entry_adjustment"("adjustment_id");
CREATE INDEX "payroll_entry_adjustment_payroll_entry_id_idx" ON "payroll_entry_adjustment"("payroll_entry_id");
CREATE INDEX "payroll_entry_adjustment_company_id_idx" ON "payroll_entry_adjustment"("company_id");
CREATE INDEX "employee_payment_payroll_entry_id_idx" ON "employee_payment"("payroll_entry_id");
CREATE INDEX "employee_payment_company_id_idx" ON "employee_payment"("company_id");

-- AddForeignKey
ALTER TABLE "employee_financial_adjustment" ADD CONSTRAINT "employee_financial_adjustment_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_financial_adjustment" ADD CONSTRAINT "employee_financial_adjustment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payroll" ADD CONSTRAINT "employee_payroll_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_payroll_id_company_id_fkey" FOREIGN KEY ("payroll_id", "company_id") REFERENCES "employee_payroll"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_line" ADD CONSTRAINT "payroll_entry_line_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_line" ADD CONSTRAINT "payroll_entry_line_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "employee_time_type"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_line" ADD CONSTRAINT "payroll_entry_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_adjustment_id_company_id_fkey" FOREIGN KEY ("adjustment_id", "company_id") REFERENCES "employee_financial_adjustment"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
