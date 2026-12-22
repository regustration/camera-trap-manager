-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('PENDING', 'DONE');

-- CreateEnum
CREATE TYPE "VisitResult" AS ENUM ('COLLECTED', 'NO_DATA', 'NOT_REACHED');

-- AlterTable
ALTER TABLE "Deployment" ADD COLUMN     "lastVisitOn" DATE,
ADD COLUMN     "nextRetrievalOn" DATE,
ADD COLUMN     "retrievalMonths" INTEGER,
ADD COLUMN     "scheduleStatus" "ScheduleStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "reminderLeadDays" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "FieldTrip" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "plannedOn" DATE NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "FieldTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldVisit" (
    "id" UUID NOT NULL,
    "tripId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "status" "VisitStatus" NOT NULL DEFAULT 'PENDING',
    "dueOn" DATE,
    "actualOn" DATE,
    "result" "VisitResult",
    "sdSwapped" BOOLEAN NOT NULL DEFAULT false,
    "batterySwapped" BOOLEAN NOT NULL DEFAULT false,
    "issues" TEXT[],
    "batteryPercent" INTEGER,
    "clockOffsetSec" INTEGER,
    "scheduleAfter" "ScheduleStatus",
    "nextRetrievalOn" DATE,
    "scheduleApplied" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "savedAt" TIMESTAMP(3),
    "savedById" UUID,
    "importBatchId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FieldVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitPhoto" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleChange" (
    "id" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "fromOn" DATE,
    "toOn" DATE,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "visitId" UUID,
    "userId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FieldTrip_projectId_plannedOn_idx" ON "FieldTrip"("projectId", "plannedOn");

-- CreateIndex
CREATE UNIQUE INDEX "FieldVisit_importBatchId_key" ON "FieldVisit"("importBatchId");

-- CreateIndex
CREATE INDEX "FieldVisit_projectId_status_idx" ON "FieldVisit"("projectId", "status");

-- CreateIndex
CREATE INDEX "FieldVisit_deploymentId_actualOn_idx" ON "FieldVisit"("deploymentId", "actualOn");

-- CreateIndex
CREATE UNIQUE INDEX "FieldVisit_tripId_deploymentId_key" ON "FieldVisit"("tripId", "deploymentId");

-- CreateIndex
CREATE INDEX "VisitPhoto_visitId_idx" ON "VisitPhoto"("visitId");

-- CreateIndex
CREATE INDEX "ScheduleChange_deploymentId_createdAt_idx" ON "ScheduleChange"("deploymentId", "createdAt");

-- AddForeignKey
ALTER TABLE "FieldTrip" ADD CONSTRAINT "FieldTrip_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldTrip" ADD CONSTRAINT "FieldTrip_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldVisit" ADD CONSTRAINT "FieldVisit_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "FieldTrip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldVisit" ADD CONSTRAINT "FieldVisit_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldVisit" ADD CONSTRAINT "FieldVisit_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldVisit" ADD CONSTRAINT "FieldVisit_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldVisit" ADD CONSTRAINT "FieldVisit_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitPhoto" ADD CONSTRAINT "VisitPhoto_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "FieldVisit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
