-- A rejected payment keeps who rejected it, when and why. Payments rejected before this
-- migration have no reason, so the fields are either all set or all empty on REJECTED.
ALTER TABLE "employee_payment"
    ADD COLUMN "reject_reason" TEXT,
    ADD COLUMN "rejected_by_id" TEXT,
    ADD COLUMN "rejected_at" TIMESTAMPTZ(3);

ALTER TABLE "employee_payment" ADD CONSTRAINT "employee_payment_rejected_by_id_company_id_fkey" FOREIGN KEY ("rejected_by_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_payment"
    ADD CONSTRAINT "employee_payment_reject_check" CHECK (
        ("reject_reason" IS NULL AND "rejected_by_id" IS NULL AND "rejected_at" IS NULL)
        OR ("status" = 'REJECTED'
            AND "reject_reason" IS NOT NULL AND "rejected_by_id" IS NOT NULL AND "rejected_at" IS NOT NULL)
    );
