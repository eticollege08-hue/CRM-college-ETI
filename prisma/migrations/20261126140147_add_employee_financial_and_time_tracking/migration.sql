/*
  Warnings:

  - The `currency` column on the `employee_compensations` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('UAH', 'USD', 'EUR');

-- AlterTable
ALTER TABLE "employee_compensations" DROP COLUMN "currency",
ADD COLUMN     "currency" "Currency";

-- CreateTable
CREATE TABLE "employee_hours_type" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "multiplier" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "employee_hours_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_hours" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "employee_id" TEXT NOT NULL,
    "type_id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_hours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_hours_type_company_id_idx" ON "employee_hours_type"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_hours_type_company_id_name_key" ON "employee_hours_type"("company_id", "name");

-- CreateIndex
CREATE INDEX "employee_hours_employee_id_started_at_idx" ON "employee_hours"("employee_id", "started_at");

-- AddForeignKey
ALTER TABLE "employee_hours_type" ADD CONSTRAINT "employee_hours_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_hours" ADD CONSTRAINT "employee_hours_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_hours" ADD CONSTRAINT "employee_hours_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "employee_hours_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
