-- Time, leave and payroll in one migration: replaces the branch history from
-- 20261126140147_add_employee_financial_and_time_tracking to 20261205230000_payroll_paid_leave.
-- No data is carried over: employee_compensations is dropped and salaries start empty.

-- EXCLUDE constraints below compare ids with = inside a GiST index.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('UAH', 'USD', 'EUR');

-- CreateEnum
CREATE TYPE "TimeTypeCategory" AS ENUM ('WORK', 'LEAVE');

-- CreateEnum
CREATE TYPE "LeaveAccrualUnit" AS ENUM ('DAY', 'WEEK', 'MONTH', 'YEAR');

-- CreateEnum
CREATE TYPE "LeaveTransactionType" AS ENUM ('ACCRUAL', 'USAGE');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "WorkDayStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FinancialAdjustmentType" AS ENUM ('BONUS', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('OPEN', 'CLOSED', 'PAID');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED');

-- DropForeignKey
ALTER TABLE "employee_compensations" DROP CONSTRAINT "employee_compensations_employee_id_company_id_fkey";

-- DropForeignKey
ALTER TABLE "employee_compensations" DROP CONSTRAINT "employee_compensations_company_id_fkey";

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "hire_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "leave_request_id" TEXT;

-- DropTable
DROP TABLE "employee_compensations";

-- CreateTable
CREATE TABLE "employee_salaries" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "effective_from" DATE NOT NULL,
    "created_by_id" TEXT,
    "superseded_at" TIMESTAMPTZ(3),
    "superseded_by_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_salaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_types" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "type" "TimeTypeCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "code_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "time_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_time_policies" (
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'WORK',
    "default_multiplier" DECIMAL(5,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_time_policies_pkey" PRIMARY KEY ("time_type_id")
);

-- CreateTable
CREATE TABLE "leave_policies" (
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'LEAVE',
    "has_balance" BOOLEAN NOT NULL,
    "initial_grant" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual_amount" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual_interval" INTEGER,
    "accrual_unit" "LeaveAccrualUnit",
    "allow_negative_balance" BOOLEAN NOT NULL DEFAULT false,
    "is_paid" BOOLEAN NOT NULL,
    "pay_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("time_type_id")
);

-- CreateTable
CREATE TABLE "employee_leave_balances" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'LEAVE',
    "balance" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "accrual_anchor" DATE NOT NULL,
    "accrued_periods" INTEGER NOT NULL DEFAULT 0,
    "granted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_leave_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leave_transactions" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "type" "LeaveTransactionType" NOT NULL,
    "amount" DECIMAL(8,2) NOT NULL,
    "description" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "leave_request_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_leave_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leave_requests" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "used_days" INTEGER NOT NULL DEFAULT 0,
    "used_through" DATE,
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_time_type" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "project_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active_time_type_id" TEXT,

    CONSTRAINT "project_time_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_work_day" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "status" "WorkDayStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_work_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_time_entry" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "work_day_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "type_id" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_time_entry_pkey" PRIMARY KEY ("id")
);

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
    "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_financial_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_payroll" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "working_hours" INTEGER NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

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
CREATE TABLE "payroll_entry_leave" (
    "leave_request_id" TEXT NOT NULL,
    "leave_date" DATE NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "type_name" TEXT NOT NULL,
    "pay_multiplier" DECIMAL(5,2) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "hourly_rate" DECIMAL(18,6) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entry_leave_pkey" PRIMARY KEY ("leave_request_id","leave_date")
);

-- CreateTable
CREATE TABLE "payroll_entry_time" (
    "time_entry_id" TEXT NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "type_name" TEXT NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "hourly_rate" DECIMAL(18,6) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entry_time_pkey" PRIMARY KEY ("time_entry_id")
);

-- CreateTable
CREATE TABLE "payroll_entry_adjustment" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "adjustment_id" TEXT NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,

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
    "cancel_reason" TEXT,
    "cancelled_by_id" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_salaries_employee_id_effective_from_idx" ON "employee_salaries"("employee_id", "effective_from");

-- CreateIndex
CREATE INDEX "employee_salaries_company_id_idx" ON "employee_salaries"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salaries_id_company_id_key" ON "employee_salaries"("id", "company_id");

-- CreateIndex
CREATE INDEX "time_types_company_id_type_idx" ON "time_types"("company_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "time_types_id_company_id_key" ON "time_types"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "time_types_id_company_id_type_key" ON "time_types"("id", "company_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "time_types_company_id_code_name_key" ON "time_types"("company_id", "code_name");

-- CreateIndex
CREATE UNIQUE INDEX "time_types_company_id_name_key_key" ON "time_types"("company_id", "name_key");

-- CreateIndex
CREATE INDEX "work_time_policies_company_id_idx" ON "work_time_policies"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_time_policies_time_type_id_company_id_time_type_catego_key" ON "work_time_policies"("time_type_id", "company_id", "time_type_category");

-- CreateIndex
CREATE INDEX "leave_policies_company_id_idx" ON "leave_policies"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policies_time_type_id_company_id_time_type_category_key" ON "leave_policies"("time_type_id", "company_id", "time_type_category");

-- CreateIndex
CREATE INDEX "employee_leave_balances_time_type_id_company_id_idx" ON "employee_leave_balances"("time_type_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_leave_balances_company_id_idx" ON "employee_leave_balances"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_balances_employee_id_time_type_id_key" ON "employee_leave_balances"("employee_id", "time_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_balances_employee_id_time_type_id_company_id_key" ON "employee_leave_balances"("employee_id", "time_type_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_leave_transactions_employee_id_time_type_id_create_idx" ON "employee_leave_transactions"("employee_id", "time_type_id", "created_at");

-- CreateIndex
CREATE INDEX "employee_leave_transactions_leave_request_id_company_id_idx" ON "employee_leave_transactions"("leave_request_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_leave_transactions_company_id_idx" ON "employee_leave_transactions"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_transactions_company_id_idempotency_key_key" ON "employee_leave_transactions"("company_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "employee_leave_requests_company_id_status_idx" ON "employee_leave_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "employee_leave_requests_employee_id_start_date_idx" ON "employee_leave_requests"("employee_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_requests_id_company_id_key" ON "employee_leave_requests"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_requests_id_employee_id_company_id_time_type_key" ON "employee_leave_requests"("id", "employee_id", "company_id", "time_type_id");

-- CreateIndex
CREATE INDEX "project_time_type_time_type_id_company_id_idx" ON "project_time_type"("time_type_id", "company_id");

-- CreateIndex
CREATE INDEX "project_time_type_company_id_idx" ON "project_time_type"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_time_type_id_company_id_key" ON "project_time_type"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_time_type_id_project_id_company_id_key" ON "project_time_type"("id", "project_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_time_type_project_id_active_time_type_id_key" ON "project_time_type"("project_id", "active_time_type_id");

-- CreateIndex
CREATE INDEX "employee_work_day_company_id_status_idx" ON "employee_work_day"("company_id", "status");

-- CreateIndex
CREATE INDEX "employee_work_day_company_id_work_date_idx" ON "employee_work_day"("company_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_work_day_employee_id_work_date_key" ON "employee_work_day"("employee_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_work_day_id_company_id_key" ON "employee_work_day"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_work_day_id_employee_id_company_id_key" ON "employee_work_day"("id", "employee_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_time_entry_project_id_company_id_idx" ON "employee_time_entry"("project_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_time_entry_type_id_project_id_company_id_idx" ON "employee_time_entry"("type_id", "project_id", "company_id");

-- CreateIndex
CREATE INDEX "employee_time_entry_company_id_idx" ON "employee_time_entry"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_time_entry_work_day_id_project_id_type_id_key" ON "employee_time_entry"("work_day_id", "project_id", "type_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_time_entry_id_company_id_key" ON "employee_time_entry"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_time_entry_id_employee_id_company_id_type_id_key" ON "employee_time_entry"("id", "employee_id", "company_id", "type_id");

-- CreateIndex
CREATE INDEX "employee_financial_adjustment_employee_id_idx" ON "employee_financial_adjustment"("employee_id");

-- CreateIndex
CREATE INDEX "employee_financial_adjustment_company_id_idx" ON "employee_financial_adjustment"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_financial_adjustment_id_company_id_key" ON "employee_financial_adjustment"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_financial_adjustment_id_employee_id_company_id_cur_key" ON "employee_financial_adjustment"("id", "employee_id", "company_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_company_id_period_start_key" ON "employee_payroll"("company_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_id_company_id_key" ON "employee_payroll"("id", "company_id");

-- CreateIndex
CREATE INDEX "employee_payroll_entry_payroll_id_idx" ON "employee_payroll_entry"("payroll_id");

-- CreateIndex
CREATE INDEX "employee_payroll_entry_company_id_idx" ON "employee_payroll_entry"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_entry_id_company_id_key" ON "employee_payroll_entry"("id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_entry_id_employee_id_company_id_key" ON "employee_payroll_entry"("id", "employee_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_entry_id_employee_id_company_id_currency_key" ON "employee_payroll_entry"("id", "employee_id", "company_id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "employee_payroll_entry_employee_id_payroll_id_key" ON "employee_payroll_entry"("employee_id", "payroll_id");

-- CreateIndex
CREATE INDEX "payroll_entry_leave_payroll_entry_id_idx" ON "payroll_entry_leave"("payroll_entry_id");

-- CreateIndex
CREATE INDEX "payroll_entry_leave_employee_id_leave_date_idx" ON "payroll_entry_leave"("employee_id", "leave_date");

-- CreateIndex
CREATE INDEX "payroll_entry_leave_company_id_idx" ON "payroll_entry_leave"("company_id");

-- CreateIndex
CREATE INDEX "payroll_entry_time_payroll_entry_id_idx" ON "payroll_entry_time"("payroll_entry_id");

-- CreateIndex
CREATE INDEX "payroll_entry_time_employee_id_work_date_idx" ON "payroll_entry_time"("employee_id", "work_date");

-- CreateIndex
CREATE INDEX "payroll_entry_time_time_type_id_idx" ON "payroll_entry_time"("time_type_id");

-- CreateIndex
CREATE INDEX "payroll_entry_time_company_id_idx" ON "payroll_entry_time"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_entry_time_time_entry_id_employee_id_company_id_tim_key" ON "payroll_entry_time"("time_entry_id", "employee_id", "company_id", "time_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_entry_adjustment_adjustment_id_key" ON "payroll_entry_adjustment"("adjustment_id");

-- CreateIndex
CREATE INDEX "payroll_entry_adjustment_payroll_entry_id_idx" ON "payroll_entry_adjustment"("payroll_entry_id");

-- CreateIndex
CREATE INDEX "payroll_entry_adjustment_company_id_idx" ON "payroll_entry_adjustment"("company_id");

-- CreateIndex
CREATE INDEX "employee_payment_payroll_entry_id_idx" ON "employee_payment"("payroll_entry_id");

-- CreateIndex
CREATE INDEX "employee_payment_company_id_idx" ON "employee_payment"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "events_leave_request_id_company_id_key" ON "events"("leave_request_id", "company_id");

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_created_by_id_company_id_fkey" FOREIGN KEY ("created_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_superseded_by_id_company_id_fkey" FOREIGN KEY ("superseded_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_types" ADD CONSTRAINT "time_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_time_policies" ADD CONSTRAINT "work_time_policies_time_type_id_company_id_time_type_categ_fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_time_policies" ADD CONSTRAINT "work_time_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_time_type_id_company_id_time_type_category_fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_time_type_id_company_id_time_type__fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_employee_id_time_type_id_compa_fkey" FOREIGN KEY ("employee_id", "time_type_id", "company_id") REFERENCES "employee_leave_balances"("employee_id", "time_type_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_leave_request_id_company_id_fkey" FOREIGN KEY ("leave_request_id", "company_id") REFERENCES "employee_leave_requests"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_employee_id_time_type_id_company_i_fkey" FOREIGN KEY ("employee_id", "time_type_id", "company_id") REFERENCES "employee_leave_balances"("employee_id", "time_type_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_reviewed_by_id_company_id_fkey" FOREIGN KEY ("reviewed_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "time_types"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_work_day" ADD CONSTRAINT "employee_work_day_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_work_day" ADD CONSTRAINT "employee_work_day_reviewed_by_id_company_id_fkey" FOREIGN KEY ("reviewed_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_work_day" ADD CONSTRAINT "employee_work_day_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_work_day_id_employee_id_company_id_fkey" FOREIGN KEY ("work_day_id", "employee_id", "company_id") REFERENCES "employee_work_day"("id", "employee_id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_type_id_project_id_company_id_fkey" FOREIGN KEY ("type_id", "project_id", "company_id") REFERENCES "project_time_type"("id", "project_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_financial_adjustment" ADD CONSTRAINT "employee_financial_adjustment_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_financial_adjustment" ADD CONSTRAINT "employee_financial_adjustment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payroll" ADD CONSTRAINT "employee_payroll_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_payroll_id_company_id_fkey" FOREIGN KEY ("payroll_id", "company_id") REFERENCES "employee_payroll"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payroll_entry" ADD CONSTRAINT "employee_payroll_entry_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_leave_request_id_employee_id_company_i_fkey" FOREIGN KEY ("leave_request_id", "employee_id", "company_id", "time_type_id") REFERENCES "employee_leave_requests"("id", "employee_id", "company_id", "time_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_payroll_entry_id_employee_id_company_i_fkey" FOREIGN KEY ("payroll_entry_id", "employee_id", "company_id") REFERENCES "employee_payroll_entry"("id", "employee_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "time_types"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_time_entry_id_employee_id_company_id_ti_fkey" FOREIGN KEY ("time_entry_id", "employee_id", "company_id", "time_type_id") REFERENCES "employee_time_entry"("id", "employee_id", "company_id", "type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_payroll_entry_id_employee_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "employee_id", "company_id") REFERENCES "employee_payroll_entry"("id", "employee_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "project_time_type"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_time" ADD CONSTRAINT "payroll_entry_time_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_adjustment_id_employee_id_company_fkey" FOREIGN KEY ("adjustment_id", "employee_id", "company_id", "currency") REFERENCES "employee_financial_adjustment"("id", "employee_id", "company_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_payroll_entry_id_employee_id_comp_fkey" FOREIGN KEY ("payroll_entry_id", "employee_id", "company_id", "currency") REFERENCES "employee_payroll_entry"("id", "employee_id", "company_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_adjustment" ADD CONSTRAINT "payroll_entry_adjustment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_cancelled_by_id_company_id_fkey" FOREIGN KEY ("cancelled_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_leave_request_id_company_id_fkey" FOREIGN KEY ("leave_request_id", "company_id") REFERENCES "employee_leave_requests"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------
-- Constraints Prisma does not describe.
-- ---------------------------------------------------------------------------------------------

-- Time types and policies. With the composite foreign keys, only a WORK type has a work policy and
-- only a LEAVE type has a leave policy or balance.
ALTER TABLE "work_time_policies"
    ADD CONSTRAINT "work_time_policies_work_only" CHECK ("time_type_category" = 'WORK'),
    ADD CONSTRAINT "work_time_policies_default_multiplier_range" CHECK ("default_multiplier" >= 0);

ALTER TABLE "leave_policies"
    ADD CONSTRAINT "leave_policies_leave_only" CHECK ("time_type_category" = 'LEAVE'),
    ADD CONSTRAINT "leave_policies_amounts_not_negative" CHECK ("initial_grant" >= 0 AND "accrual_amount" >= 0),
    -- Recurring accrual needs a whole positive interval and its unit; no accrual means neither.
    ADD CONSTRAINT "leave_policies_accrual_shape" CHECK (
        ("accrual_amount" = 0 AND "accrual_interval" IS NULL AND "accrual_unit" IS NULL)
        OR ("accrual_amount" > 0 AND "accrual_interval" >= 1 AND "accrual_unit" IS NOT NULL)
    ),
    -- Without a balance nothing is granted, accrued or overdrawn.
    ADD CONSTRAINT "leave_policies_balance_shape" CHECK (
        "has_balance"
        OR ("initial_grant" = 0 AND "accrual_amount" = 0 AND NOT "allow_negative_balance")
    ),
    ADD CONSTRAINT "leave_policies_pay_shape" CHECK (
        ("is_paid" AND "pay_multiplier" > 0) OR (NOT "is_paid" AND "pay_multiplier" = 0)
    );

-- An active project type version carries its own type id; an inactive one never does.
ALTER TABLE "project_time_type" ADD CONSTRAINT "project_time_type_active_time_type_id_check" CHECK (
    ("is_active" AND "active_time_type_id" = "time_type_id")
    OR (NOT "is_active" AND "active_time_type_id" IS NULL)
);

-- Leave balances and their append-only history.
ALTER TABLE "employee_leave_balances"
    ADD CONSTRAINT "employee_leave_balances_leave_only" CHECK ("time_type_category" = 'LEAVE'),
    ADD CONSTRAINT "employee_leave_balances_accrued_periods_not_negative" CHECK ("accrued_periods" >= 0);

ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_amount_sign" CHECK (
    ("type" = 'ACCRUAL' AND "amount" > 0) OR ("type" = 'USAGE' AND "amount" < 0)
);

-- Corrections are new rows, never edits.
CREATE FUNCTION "employee_leave_transactions_immutable"() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'employee_leave_transactions rows cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_leave_transactions_immutable"
BEFORE UPDATE OR DELETE ON "employee_leave_transactions"
FOR EACH ROW EXECUTE FUNCTION "employee_leave_transactions_immutable"();

-- Leave requests.
ALTER TABLE "employee_leave_requests"
    ADD CONSTRAINT "employee_leave_requests_dates" CHECK ("start_date" <= "end_date"),
    ADD CONSTRAINT "employee_leave_requests_days" CHECK ("days" >= 1 AND "used_days" >= 0 AND "used_days" <= "days"),
    ADD CONSTRAINT "employee_leave_requests_used_through" CHECK (
        "used_through" IS NULL OR ("used_through" >= "start_date" AND "used_through" <= "end_date")
    ),
    -- Pending, approved and completed requests of one employee never share a day, whatever their type.
    ADD CONSTRAINT "employee_leave_request_no_overlap" EXCLUDE USING gist (
        "employee_id" WITH =,
        daterange("start_date", "end_date", '[]') WITH &&
    ) WHERE ("status" IN ('PENDING', 'APPROVED', 'COMPLETED'));

-- Salary versions: one active version per employee and date; rows never change except that a
-- replacement marks the old one superseded, once.
ALTER TABLE "employee_salaries"
    ADD CONSTRAINT "employee_salaries_amount_check" CHECK ("amount" >= 0),
    ADD CONSTRAINT "employee_salaries_superseded_check" CHECK (
        "superseded_by_id" IS NULL OR "superseded_at" IS NOT NULL
    );

CREATE UNIQUE INDEX "employee_salaries_active_unique"
    ON "employee_salaries"("employee_id", "effective_from")
    WHERE "superseded_at" IS NULL;

CREATE FUNCTION "employee_salaries_immutable"() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'UPDATE'
        AND OLD."superseded_at" IS NULL
        AND NEW."superseded_at" IS NOT NULL
        AND (NEW."id", NEW."company_id", NEW."employee_id", NEW."amount", NEW."currency",
             NEW."effective_from", NEW."created_by_id", NEW."created_at")
            IS NOT DISTINCT FROM
            (OLD."id", OLD."company_id", OLD."employee_id", OLD."amount", OLD."currency",
             OLD."effective_from", OLD."created_by_id", OLD."created_at")
    THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'employee_salaries rows cannot be changed or deleted, only superseded once';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_salaries_immutable"
BEFORE UPDATE OR DELETE ON "employee_salaries"
FOR EACH ROW EXECUTE FUNCTION "employee_salaries_immutable"();

-- Work days: review fields match the status.
ALTER TABLE "employee_work_day" ADD CONSTRAINT "employee_work_day_status_check" CHECK (
    ("status" = 'DRAFT'
        AND "submitted_at" IS NULL AND "reviewed_by_id" IS NULL AND "reviewed_at" IS NULL
        AND "rejection_reason" IS NULL)
    OR ("status" = 'PENDING'
        AND "submitted_at" IS NOT NULL AND "reviewed_by_id" IS NULL AND "reviewed_at" IS NULL
        AND "rejection_reason" IS NULL)
    OR ("status" = 'APPROVED'
        AND "submitted_at" IS NOT NULL AND "reviewed_by_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
        AND "rejection_reason" IS NULL)
    OR ("status" = 'REJECTED'
        AND "submitted_at" IS NOT NULL AND "reviewed_by_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
        AND "rejection_reason" IS NOT NULL)
);

ALTER TABLE "employee_time_entry" ADD CONSTRAINT "employee_time_entry_minutes_check" CHECK ("minutes" BETWEEN 1 AND 1440);

-- Payroll is a calendar month.
ALTER TABLE "employee_payroll" ADD CONSTRAINT "employee_payroll_month_check" CHECK (
    "period_start" = date_trunc('month', "period_start")::date
    AND "period_end" = ("period_start" + INTERVAL '1 month')::date
    AND "working_hours" >= 0
);

ALTER TABLE "payroll_entry_time"
    ADD CONSTRAINT "payroll_entry_time_minutes_check" CHECK ("minutes" > 0),
    ADD CONSTRAINT "payroll_entry_time_multiplier_check" CHECK ("multiplier" >= 0),
    ADD CONSTRAINT "payroll_entry_time_hourly_rate_check" CHECK ("hourly_rate" >= 0);

ALTER TABLE "payroll_entry_leave"
    ADD CONSTRAINT "payroll_entry_leave_minutes_check" CHECK ("minutes" > 0),
    ADD CONSTRAINT "payroll_entry_leave_pay_multiplier_check" CHECK ("pay_multiplier" >= 0),
    ADD CONSTRAINT "payroll_entry_leave_hourly_rate_check" CHECK ("hourly_rate" >= 0);

ALTER TABLE "employee_financial_adjustment" ADD CONSTRAINT "employee_financial_adjustment_amount_check" CHECK ("amount" > 0);

-- Payments: paidAt only when PAID; cancel fields exactly when CANCELLED.
ALTER TABLE "employee_payment"
    ADD CONSTRAINT "employee_payment_amount_check" CHECK ("amount" > 0),
    ADD CONSTRAINT "employee_payment_paid_at_check" CHECK (("status" = 'PAID') = ("paid_at" IS NOT NULL)),
    ADD CONSTRAINT "employee_payment_cancel_check" CHECK (
        ("status" = 'CANCELLED'
            AND "cancel_reason" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancelled_at" IS NOT NULL)
        OR ("status" <> 'CANCELLED'
            AND "cancel_reason" IS NULL AND "cancelled_by_id" IS NULL AND "cancelled_at" IS NULL)
    );
