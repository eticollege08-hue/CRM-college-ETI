ALTER TABLE "estimates"
    ADD COLUMN "time_min" DOUBLE PRECISION,
    ADD COLUMN "time_max" DOUBLE PRECISION,
    ADD COLUMN "payment_min" DECIMAL(12,2),
    ADD COLUMN "payment_max" DECIMAL(12,2),
    ADD COLUMN "currency" VARCHAR(3) NOT NULL DEFAULT 'USD';

UPDATE "estimates"
SET "time_min" = "time",
    "time_max" = "time",
    "payment_min" = "payment",
    "payment_max" = "payment";
