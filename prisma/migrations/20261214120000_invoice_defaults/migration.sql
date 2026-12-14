ALTER TABLE "companies" ADD COLUMN "invoice_defaults" JSONB;
ALTER TABLE "companies" ADD COLUMN "invoice_next_number" INTEGER NOT NULL DEFAULT 1 CHECK ("invoice_next_number" >= 1);
