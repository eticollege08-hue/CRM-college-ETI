ALTER TABLE "companies" ADD COLUMN "invoice_seller" JSONB;
CREATE TYPE "InvoiceStatus" AS ENUM ('Draft','Issued','Paid','Cancelled');
CREATE TABLE "invoices" (
    "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "project_id" TEXT,
    "number" TEXT NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'Draft',
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL CHECK ("due_date" >= "issue_date"),
    "details" JSONB NOT NULL,
    FOREIGN KEY ("project_id","company_id") REFERENCES "projects"("id","company_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "invoices_company_id_number_key" ON "invoices"("company_id","number");
CREATE INDEX "invoices_company_id_issue_date_id_idx" ON "invoices"("company_id","issue_date","id");
