-- Existing adjustments were linked by created_at, so that is their effective moment.
ALTER TABLE "employee_financial_adjustment"
    ADD COLUMN "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "employee_financial_adjustment" SET "effective_at" = "created_at";
