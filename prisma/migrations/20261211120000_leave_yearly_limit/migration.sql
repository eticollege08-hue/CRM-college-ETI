-- A type without a balance may cap how many days one employee takes in a calendar year
-- (approved, completed and pending requests count); NULL means no limit. Every company sets
-- its own limits through the leave policy API, so existing policies stay without one.
ALTER TABLE "leave_policies" ADD COLUMN "yearly_limit" DECIMAL(6,2);

ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_yearly_limit_shape" CHECK (
    "yearly_limit" IS NULL OR ("yearly_limit" > 0 AND NOT "has_balance")
);
