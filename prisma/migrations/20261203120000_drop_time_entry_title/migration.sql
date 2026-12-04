-- Time entries no longer carry a title or description; existing values are discarded.
ALTER TABLE "employee_time_entry" DROP COLUMN "title",
DROP COLUMN "description";
