-- Leave balances: one per employee and LEAVE type, changed only together with an immutable
-- transaction row. Employees get a hire date that anchors accrual; employees that already exist
-- get the migration date (Europe/Kyiv), so nothing is accrued for the time before this release.
-- Current employees get their balances here, including the initial grant of the policy.

CREATE TYPE "LeaveTransactionType" AS ENUM ('ACCRUAL', 'USAGE');

ALTER TABLE "employees" ADD COLUMN "hire_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "employees" SET "hire_date" = (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Kyiv')::DATE;

CREATE TABLE "employee_leave_balances" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'LEAVE',
    "balance" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "accrual_anchor" DATE NOT NULL,
    "accrued_periods" INTEGER NOT NULL DEFAULT 0,
    "granted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_leave_balances_pkey" PRIMARY KEY ("id"),
    -- With the composite foreign key below, a balance always belongs to a LEAVE type.
    CONSTRAINT "employee_leave_balances_leave_only" CHECK ("time_type_category" = 'LEAVE'),
    CONSTRAINT "employee_leave_balances_accrued_periods_not_negative" CHECK ("accrued_periods" >= 0)
);

CREATE INDEX "employee_leave_balances_time_type_id_company_id_idx" ON "employee_leave_balances"("time_type_id", "company_id");
CREATE INDEX "employee_leave_balances_company_id_idx" ON "employee_leave_balances"("company_id");
CREATE UNIQUE INDEX "employee_leave_balances_employee_id_time_type_id_key" ON "employee_leave_balances"("employee_id", "time_type_id");
CREATE UNIQUE INDEX "employee_leave_balances_employee_id_time_type_id_company_id_key" ON "employee_leave_balances"("employee_id", "time_type_id", "company_id");

ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_employee_id_company_id_fkey" FOREIGN KEY ("employee_id", "company_id") REFERENCES "employees"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_time_type_id_company_id_time_type__fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_balances" ADD CONSTRAINT "employee_leave_balances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "employee_leave_transactions" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "time_type_id" TEXT NOT NULL,
    "type" "LeaveTransactionType" NOT NULL,
    "amount" DECIMAL(8,2) NOT NULL,
    "description" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_leave_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_leave_transactions_amount_sign" CHECK (
        ("type" = 'ACCRUAL' AND "amount" > 0) OR ("type" = 'USAGE' AND "amount" < 0)
    )
);

CREATE INDEX "employee_leave_transactions_employee_id_time_type_id_create_idx" ON "employee_leave_transactions"("employee_id", "time_type_id", "created_at");
CREATE INDEX "employee_leave_transactions_company_id_idx" ON "employee_leave_transactions"("company_id");
CREATE UNIQUE INDEX "employee_leave_transactions_company_id_idempotency_key_key" ON "employee_leave_transactions"("company_id", "idempotency_key");

ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_employee_id_time_type_id_compa_fkey" FOREIGN KEY ("employee_id", "time_type_id", "company_id") REFERENCES "employee_leave_balances"("employee_id", "time_type_id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_leave_transactions" ADD CONSTRAINT "employee_leave_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The history is append-only: corrections are new rows, never edits.
CREATE FUNCTION "employee_leave_transactions_immutable"() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'employee_leave_transactions rows cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_leave_transactions_immutable"
BEFORE UPDATE OR DELETE ON "employee_leave_transactions"
FOR EACH ROW EXECUTE FUNCTION "employee_leave_transactions_immutable"();

-- Balances of current employees; dismissed ones keep none. The initial grant is applied at once,
-- with the same idempotency key the application uses (src/modules/leave-balances).
INSERT INTO "employee_leave_balances" (
    "company_id", "employee_id", "time_type_id", "balance", "accrual_anchor", "granted_at", "updated_at"
)
SELECT
    e."company_id",
    e."id",
    t."id",
    CASE WHEN p."has_balance" THEN p."initial_grant" ELSE 0 END,
    e."hire_date",
    CASE WHEN p."has_balance" AND p."initial_grant" > 0 THEN CURRENT_TIMESTAMP END,
    CURRENT_TIMESTAMP
FROM "employees" e
JOIN "time_types" t ON t."company_id" = e."company_id" AND t."type" = 'LEAVE'
JOIN "leave_policies" p ON p."time_type_id" = t."id"
WHERE e."deleted_at" IS NULL;

INSERT INTO "employee_leave_transactions" (
    "company_id", "employee_id", "time_type_id", "type", "amount", "description", "idempotency_key"
)
SELECT
    b."company_id",
    b."employee_id",
    b."time_type_id",
    'ACCRUAL',
    b."balance",
    'Initial grant',
    'grant:' || b."employee_id" || ':' || b."time_type_id"
FROM "employee_leave_balances" b
WHERE b."granted_at" IS NOT NULL;
