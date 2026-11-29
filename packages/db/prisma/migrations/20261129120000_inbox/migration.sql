-- CreateEnum
CREATE TYPE "InboxFileState" AS ENUM ('SEEN', 'READY', 'RUNNING', 'IMPORTED', 'DUPLICATE', 'FAILED', 'IGNORED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BatchStatus" ADD VALUE 'PENDING_ASSIGN';
ALTER TYPE "BatchStatus" ADD VALUE 'ASSIGNED';

-- DropForeignKey
ALTER TABLE "ImportBatch" DROP CONSTRAINT "ImportBatch_uploadedById_fkey";

-- AlterTable
ALTER TABLE "ImportBatch" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "assignedById" UUID,
ADD COLUMN     "heartbeatAt" TIMESTAMP(3),
ADD COLUMN     "inboxFolder" TEXT,
ADD COLUMN     "projectId" UUID,
ALTER COLUMN "uploadedById" DROP NOT NULL;

-- CreateTable
CREATE TABLE "InboxFile" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "relPath" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "mtime" TIMESTAMP(3) NOT NULL,
    "state" "InboxFileState" NOT NULL DEFAULT 'SEEN',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "mediaId" UUID,
    "error" TEXT,

    CONSTRAINT "InboxFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboxFile_batchId_state_idx" ON "InboxFile"("batchId", "state");

-- CreateIndex
CREATE INDEX "InboxFile_source_ref_idx" ON "InboxFile"("source", "ref");

-- CreateIndex
CREATE INDEX "ImportBatch_projectId_status_idx" ON "ImportBatch"("projectId", "status");

-- CreateIndex
CREATE INDEX "ImportBatch_status_heartbeatAt_idx" ON "ImportBatch"("status", "heartbeatAt");

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxFile" ADD CONSTRAINT "InboxFile_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

