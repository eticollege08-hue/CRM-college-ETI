-- Every LEAVE type gets a leave policy: whether it keeps a balance, how days are granted and
-- accrued, and whether it is paid. Existing LEAVE types get the same defaults as the seed
-- (SYSTEM_TIME_TYPES in src/scripts/time-types-seed.script.ts); any other LEAVE type gets a
-- policy without balance or pay. The defaults are product choices, not legal requirements.

CREATE TYPE "LeaveAccrualUnit" AS ENUM ('DAY', 'WEEK', 'MONTH', 'YEAR');

CREATE TABLE "leave_policies" (
    "time_type_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "time_type_category" "TimeTypeCategory" NOT NULL DEFAULT 'LEAVE',
    "has_balance" BOOLEAN NOT NULL,
    "initial_grant" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual_amount" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual_interval" INTEGER,
    "accrual_unit" "LeaveAccrualUnit",
    "allow_negative_balance" BOOLEAN NOT NULL DEFAULT false,
    "is_paid" BOOLEAN NOT NULL,
    "pay_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("time_type_id"),
    -- With the composite foreign key below, only a LEAVE type can have a policy.
    CONSTRAINT "leave_policies_leave_only" CHECK ("time_type_category" = 'LEAVE'),
    CONSTRAINT "leave_policies_amounts_not_negative" CHECK ("initial_grant" >= 0 AND "accrual_amount" >= 0),
    -- Recurring accrual needs a whole positive interval and its unit; no accrual means neither.
    CONSTRAINT "leave_policies_accrual_shape" CHECK (
        ("accrual_amount" = 0 AND "accrual_interval" IS NULL AND "accrual_unit" IS NULL)
        OR ("accrual_amount" > 0 AND "accrual_interval" >= 1 AND "accrual_unit" IS NOT NULL)
    ),
    -- Without a balance nothing is granted, accrued or overdrawn.
    CONSTRAINT "leave_policies_balance_shape" CHECK (
        "has_balance"
        OR ("initial_grant" = 0 AND "accrual_amount" = 0 AND NOT "allow_negative_balance")
    ),
    CONSTRAINT "leave_policies_pay_shape" CHECK (
        ("is_paid" AND "pay_multiplier" > 0) OR (NOT "is_paid" AND "pay_multiplier" = 0)
    )
);

CREATE INDEX "leave_policies_company_id_idx" ON "leave_policies"("company_id");
CREATE UNIQUE INDEX "leave_policies_time_type_id_company_id_time_type_category_key" ON "leave_policies"("time_type_id", "company_id", "time_type_category");

ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_time_type_id_company_id_time_type_category_fkey" FOREIGN KEY ("time_type_id", "company_id", "time_type_category") REFERENCES "time_types"("id", "company_id", "type") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "leave_policies" (
    "time_type_id", "company_id", "has_balance", "initial_grant", "accrual_amount",
    "accrual_interval", "accrual_unit", "allow_negative_balance", "is_paid", "pay_multiplier",
    "updated_at"
)
SELECT
    t."id",
    t."company_id",
    COALESCE(d."has_balance", false),
    COALESCE(d."initial_grant", 0),
    COALESCE(d."accrual_amount", 0),
    d."accrual_interval",
    d."accrual_unit"::"LeaveAccrualUnit",
    false,
    COALESCE(d."is_paid", false),
    COALESCE(d."pay_multiplier", 0),
    CURRENT_TIMESTAMP
FROM "time_types" t
LEFT JOIN (VALUES
    ('paid_time_off',       true,  0, 2, 1,    'MONTH', true,  1.00),
    ('unpaid_leave',        false, 0, 0, NULL, NULL,    false, 0.00),
    ('paid_sick_leave',     false, 0, 0, NULL, NULL,    true,  1.00),
    ('unpaid_sick_leave',   false, 0, 0, NULL, NULL,    false, 0.00),
    ('personal_leave',      true,  3, 3, 1,    'YEAR',  true,  1.00),
    ('paid_day_off',        true,  0, 1, 3,    'MONTH', true,  0.80),
    ('unpaid_day_off',      false, 0, 0, NULL, NULL,    false, 0.00),
    -- Kept only as an inactive type by the previous migration; it used to be paid in full.
    ('paid_public_holiday', false, 0, 0, NULL, NULL,    true,  1.00)
) AS d ("code_name", "has_balance", "initial_grant", "accrual_amount", "accrual_interval", "accrual_unit", "is_paid", "pay_multiplier")
    ON d."code_name" = t."code_name"
WHERE t."type" = 'LEAVE';
