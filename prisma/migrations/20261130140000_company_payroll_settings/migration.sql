-- Payroll period start days per company; payrolls are opened from these automatically.
CREATE TABLE "company_payroll_settings" (
    "company_id" TEXT NOT NULL,
    "start_days" INTEGER[] DEFAULT ARRAY[1]::INTEGER[],
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_payroll_settings_pkey" PRIMARY KEY ("company_id")
);

ALTER TABLE "company_payroll_settings" ADD CONSTRAINT "company_payroll_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not modelled by Prisma: 1 to 4 distinct days between 1 and 31.
ALTER TABLE "company_payroll_settings"
    ADD CONSTRAINT "company_payroll_settings_start_days_check"
    CHECK (
        cardinality("start_days") BETWEEN 1 AND 4
        AND 1 <= ALL ("start_days")
        AND 31 >= ALL ("start_days")
    );
