-- AlterTable
ALTER TABLE "employees" ADD COLUMN "photo_file_id" TEXT;

-- CreateTable
CREATE TABLE "files" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "original_name" TEXT NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "files_id_company_id_key" ON "files"("id", "company_id");

-- CreateIndex
CREATE INDEX "files_company_id_idx" ON "files"("company_id");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_photo_file_id_company_id_fkey" FOREIGN KEY ("photo_file_id", "company_id") REFERENCES "files"("id", "company_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_id_company_id_fkey" FOREIGN KEY ("uploaded_by_id", "company_id") REFERENCES "user_accounts"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
