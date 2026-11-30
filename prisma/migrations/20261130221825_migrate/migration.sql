/*
  Warnings:

  - You are about to drop the column `email` on the `employees` table. All the data in the column will be lost.
  - You are about to drop the column `projects` on the `employees` table. All the data in the column will be lost.
  - You are about to drop the column `salary` on the `employees` table. All the data in the column will be lost.
  - You are about to drop the `project_members` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "project_members" DROP CONSTRAINT "project_members_employee_id_fkey";

-- DropForeignKey
ALTER TABLE "project_members" DROP CONSTRAINT "project_members_project_id_fkey";

-- DropIndex
DROP INDEX "employees_email_key";

-- AlterTable
ALTER TABLE "employees" DROP COLUMN "email",
DROP COLUMN "projects",
DROP COLUMN "salary";

-- DropTable
DROP TABLE "project_members";

-- RenameForeignKey
ALTER TABLE "project_links" RENAME CONSTRAINT "project_links_project_company_fkey" TO "project_links_project_id_company_id_fkey";

-- RenameForeignKey
ALTER TABLE "projects" RENAME CONSTRAINT "projects_owner_company_fkey" TO "projects_owner_id_company_id_fkey";
