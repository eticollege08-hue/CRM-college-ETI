-- CreateTable
CREATE TABLE "rooms" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(1000),
    "capacity" INTEGER NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_tags" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
    "company_id" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_tags_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "events" ADD COLUMN "room_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "rooms_company_id_name_key" ON "rooms"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_id_company_id_key" ON "rooms"("id", "company_id");

-- CreateIndex
CREATE INDEX "rooms_company_id_idx" ON "rooms"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "room_tags_company_id_name_key" ON "room_tags"("company_id", "name");

-- CreateIndex
CREATE INDEX "room_tags_company_id_idx" ON "room_tags"("company_id");

-- CreateIndex
CREATE INDEX "events_company_id_room_id_starts_at_ends_at_idx" ON "events"("company_id", "room_id", "starts_at", "ends_at");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_room_id_company_id_fkey" FOREIGN KEY ("room_id", "company_id") REFERENCES "rooms"("id", "company_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_tags" ADD CONSTRAINT "room_tags_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
