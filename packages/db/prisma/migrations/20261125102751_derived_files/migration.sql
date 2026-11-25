-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "finishedAt" TIMESTAMP(3),
ADD COLUMN     "startedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Media" ADD COLUMN     "proxyHeight" INTEGER,
ADD COLUMN     "proxyPath" TEXT,
ADD COLUMN     "proxySizeBytes" BIGINT,
ADD COLUMN     "proxyWidth" INTEGER,
ADD COLUMN     "thumbPath" TEXT;
