-- Leave requests: whole days of one LEAVE type, counted in Mon–Fri days. Approved days are
-- consumed as they arrive; USAGE rows of the balance history point to the request they consume.

CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED');

ALTER TABLE "employee_leave_transactions" ADD COLUMN "leave_request_id" TEXT;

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

    CONSTRAINT "employee_leave_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_leave_requests_dates" CHECK ("start_date" <= "end_date"),
    CONSTRAINT "employee_leave_requests_days" CHECK ("days" >= 1 AND "used_days" >= 0 AND "used_days" <= "days"),
    CONSTRAINT "employee_leave_requests_used_through" CHECK (
        "used_through" IS NULL OR ("used_through" >= "start_date" AND "used_through" <= "end_date")
    )
);

CREATE INDEX "employee_leave_requests_company_id_status_idx" ON "employee_leave_requests"("company_id", "status");
CREATE INDEX "employee_leave_requests_employee_id_start_date_idx" ON "employee_leave_requests"("employee_id", "start_date");
CREATE UNIQUE INDEX "employee_leave_requests_id_company_id_key" ON "employee_leave_requests"("id", "company_id");
CREATE INDEX "employee_leave_transactions_leave_request_id_company_id_idx" ON "employee_leave_transactions"("leave_request_id", "company_id");

-- Pending, approved and completed requests of one employee never share a day, whatever their
-- type. btree_gist is created by 20261127120000_time_entry_status_and_payroll.
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_request_no_overlap" EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("start_date", "end_date", '[]') WITH &&
) WHERE ("status" IN ('PENDING', 'APPROVED', 'COMPLETED'));

ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_leave_request_id_company_id_fkey" FOREIGN KEY ("leave_request_id", "company_id") REFERENCES "employee_leave_requests"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_employee_id_time_type_id_company_i_fkey" FOREIGN KEY ("employee_id", "time_type_id", "company_id") REFERENCES "employee_leave_balances"("employee_id", "time_type_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_reviewed_by_id_company_id_fkey" FOREIGN KEY ("reviewed_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_requests" ADD CONSTRAINT "employee_leave_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
