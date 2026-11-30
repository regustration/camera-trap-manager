-- CreateTable
CREATE TABLE "CloudSync" (
    "id" TEXT NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL,
    "pendingBytes" BIGINT NOT NULL,
    "thresholdBytes" BIGINT NOT NULL,
    "paused" BOOLEAN NOT NULL,

    CONSTRAINT "CloudSync_pkey" PRIMARY KEY ("id")
);
