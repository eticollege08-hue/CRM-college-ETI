-- CreateTable
CREATE TABLE "project_estimates" (
    "project_id" TEXT NOT NULL,
    "estimate_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_estimates_pkey" PRIMARY KEY ("project_id","estimate_id")
);

-- CreateIndex
CREATE INDEX "project_estimates_estimate_id_company_id_idx" ON "project_estimates"("estimate_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "estimates_id_company_id_key" ON "estimates"("id", "company_id");

-- AddForeignKey
ALTER TABLE "project_estimates" ADD CONSTRAINT "project_estimates_project_id_company_id_fkey" FOREIGN KEY ("project_id", "company_id") REFERENCES "projects"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_estimates" ADD CONSTRAINT "project_estimates_estimate_id_company_id_fkey" FOREIGN KEY ("estimate_id", "company_id") REFERENCES "estimates"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;

