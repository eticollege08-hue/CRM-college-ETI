-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "recipient_account_id" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "target_path" VARCHAR(512),
    "deduplication_key" VARCHAR(120),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_inbox_idx" ON "notifications"("company_id", "recipient_account_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "notifications_unread_idx" ON "notifications"("company_id", "recipient_account_id", "read_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_recipient_key" ON "notifications"("company_id", "recipient_account_id", "deduplication_key");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_account_id_company_id_fkey" FOREIGN KEY ("recipient_account_id", "company_id") REFERENCES "user_accounts"("id", "company_id") ON DELETE CASCADE ON UPDATE CASCADE;
