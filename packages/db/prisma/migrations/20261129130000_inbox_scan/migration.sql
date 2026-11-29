-- CreateTable
CREATE TABLE "InboxScan" (
    "source" TEXT NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "fileCount" INTEGER NOT NULL,
    "warnings" JSONB NOT NULL,

    CONSTRAINT "InboxScan_pkey" PRIMARY KEY ("source")
);
