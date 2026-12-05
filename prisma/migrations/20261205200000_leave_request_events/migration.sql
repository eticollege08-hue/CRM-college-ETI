-- An approved leave request shows in the calendar as an absence event that it owns; at most one
-- event per request. Absence events created before this release stay unlinked.
ALTER TABLE "events" ADD COLUMN "leave_request_id" TEXT;

CREATE UNIQUE INDEX "events_leave_request_id_company_id_key" ON "events"("leave_request_id", "company_id");

ALTER TABLE "events" ADD CONSTRAINT "events_leave_request_id_company_id_fkey" FOREIGN KEY ("leave_request_id", "company_id") REFERENCES "employee_leave_requests"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
