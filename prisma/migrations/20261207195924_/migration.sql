-- DropForeignKey
ALTER TABLE "employees" DROP CONSTRAINT "employees_photo_file_id_company_id_fkey";

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_photo_file_id_company_id_fkey" FOREIGN KEY ("photo_file_id", "company_id") REFERENCES "files"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
