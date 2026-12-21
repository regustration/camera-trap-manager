-- R1: per-file upload record, so a card is "imported" only when every picked file is resolved.
-- Old batches get no rows: they keep the earlier reading (finished and holds media) and are shown as "not verifiable".
-- Rollback: the table is additive; dropping it only loses the completeness detail, never media or batches.

-- CreateEnum
CREATE TYPE "UploadItemState" AS ENUM ('PENDING', 'IMPORTED', 'DUPLICATE', 'FAILED');

-- CreateTable
CREATE TABLE "UploadItem" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sizeBytes" BIGINT,
    "lastModified" BIGINT,
    "state" "UploadItemState" NOT NULL DEFAULT 'PENDING',
    "mediaId" UUID,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UploadItem_batchId_state_idx" ON "UploadItem"("batchId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "UploadItem_batchId_key_key" ON "UploadItem"("batchId", "key");

-- AddForeignKey
ALTER TABLE "UploadItem" ADD CONSTRAINT "UploadItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
