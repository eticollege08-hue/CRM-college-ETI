-- Paid leave days counted in payroll: one row per approved Mon–Fri day of a paid leave type,
-- written when the request is approved and removed when it is cancelled.

-- CreateTable
CREATE TABLE "payroll_entry_leave" (
    "leave_request_id" TEXT NOT NULL,
    "leave_date" DATE NOT NULL,
    "payroll_entry_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "type_name" TEXT NOT NULL,
    "pay_multiplier" DECIMAL(5,2) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entry_leave_pkey" PRIMARY KEY ("leave_request_id","leave_date")
);

-- CreateIndex
CREATE INDEX "payroll_entry_leave_payroll_entry_id_idx" ON "payroll_entry_leave"("payroll_entry_id");

-- CreateIndex
CREATE INDEX "payroll_entry_leave_company_id_idx" ON "payroll_entry_leave"("company_id");

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_leave_request_id_company_id_fkey" FOREIGN KEY ("leave_request_id", "company_id") REFERENCES "employee_leave_requests"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_payroll_entry_id_company_id_fkey" FOREIGN KEY ("payroll_entry_id", "company_id") REFERENCES "employee_payroll_entry"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_time_type_id_company_id_fkey" FOREIGN KEY ("time_type_id", "company_id") REFERENCES "time_types"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entry_leave" ADD CONSTRAINT "payroll_entry_leave_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Not modelled by Prisma.
ALTER TABLE "payroll_entry_leave"
    ADD CONSTRAINT "payroll_entry_leave_minutes_check" CHECK ("minutes" > 0),
    ADD CONSTRAINT "payroll_entry_leave_pay_multiplier_check" CHECK ("pay_multiplier" >= 0);
