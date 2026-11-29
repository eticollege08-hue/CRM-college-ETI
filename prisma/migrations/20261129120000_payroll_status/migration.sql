-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('OPEN', 'CLOSED', 'PAID');

-- Existing payrolls stay editable.
ALTER TABLE "employee_payroll" ADD COLUMN "status" "PayrollStatus" NOT NULL DEFAULT 'OPEN';
