CREATE TABLE "telegram_connections" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "user_account_id" TEXT NOT NULL,
    "chat_id" VARCHAR(32),
    "link_token_hash" VARCHAR(64),
    "link_token_expires_at" TIMESTAMPTZ(3),
    "connected_at" TIMESTAMPTZ(3),
    CONSTRAINT "telegram_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "telegram_connections_chat_id_key" ON "telegram_connections"("chat_id");
CREATE UNIQUE INDEX "telegram_connections_link_token_hash_key" ON "telegram_connections"("link_token_hash");
CREATE UNIQUE INDEX "telegram_connections_user_account_id_company_id_key" ON "telegram_connections"("user_account_id", "company_id");
CREATE INDEX "telegram_connections_company_id_idx" ON "telegram_connections"("company_id");

ALTER TABLE "telegram_connections" ADD CONSTRAINT "telegram_connections_user_account_id_company_id_fkey"
    FOREIGN KEY ("user_account_id", "company_id") REFERENCES "user_accounts"("id", "company_id")
    ON DELETE CASCADE ON UPDATE CASCADE;
