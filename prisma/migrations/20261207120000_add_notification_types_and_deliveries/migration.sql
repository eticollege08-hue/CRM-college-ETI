-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable: rows created before typed notifications become plain system messages.
ALTER TABLE "notifications" ADD COLUMN "payload" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN "type" VARCHAR(80) NOT NULL DEFAULT 'system.message';
ALTER TABLE "notifications" ALTER COLUMN "type" DROP DEFAULT;

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "notification_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "channel" VARCHAR(40) NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_deliveries_queue_idx" ON "notification_deliveries"("channel", "status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key" ON "notification_deliveries"("notification_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_id_company_id_key" ON "notifications"("id", "company_id");

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_company_id_fkey" FOREIGN KEY ("notification_id", "company_id") REFERENCES "notifications"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;
