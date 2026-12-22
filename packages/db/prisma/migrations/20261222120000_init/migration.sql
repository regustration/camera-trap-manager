-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'EDITOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('VIDEO', 'PHOTO');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "TimeStatus" AS ENUM ('OK', 'SUSPECT', 'CORRECTED', 'MANUAL');

-- CreateEnum
CREATE TYPE "TimeSource" AS ENUM ('OCR_OVERLAY', 'CONTAINER', 'EXIF', 'FILE_MTIME', 'FILENAME', 'MANUAL');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('UPLOADING', 'PENDING_ASSIGN', 'ASSIGNED', 'PROCESSING', 'REVIEW', 'DONE');

-- CreateEnum
CREATE TYPE "Curation" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "JobType" AS ENUM ('PROBE', 'THUMBNAIL', 'PROXY', 'OCR_OVERLAY');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('PENDING', 'DONE');

-- CreateEnum
CREATE TYPE "VisitResult" AS ENUM ('COLLECTED', 'NO_DATA', 'NOT_REACHED');

-- CreateEnum
CREATE TYPE "InboxFileState" AS ENUM ('SEEN', 'READY', 'RUNNING', 'IMPORTED', 'DUPLICATE', 'FAILED', 'IGNORED');

-- CreateEnum
CREATE TYPE "UploadItemState" AS ENUM ('PENDING', 'IMPORTED', 'DUPLICATE', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "isSuperuser" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reminderLeadDays" INTEGER NOT NULL DEFAULT 7,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectMember" (
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'VIEWER',

    CONSTRAINT "ProjectMember_pkey" PRIMARY KEY ("projectId","userId")
);

-- CreateTable
CREATE TABLE "Camera" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT,
    "serial" TEXT,
    "overlayName" TEXT,
    "note" TEXT,

    CONSTRAINT "Camera_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deployment" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "cameraId" UUID NOT NULL,
    "locationName" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "coordinateUncertainty" INTEGER,
    "cameraHeight" DOUBLE PRECISION,
    "cameraTilt" INTEGER,
    "detectionDistance" DOUBLE PRECISION,
    "baitUse" BOOLEAN,
    "habitat" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Taipei',
    "deploymentStart" TIMESTAMP(3),
    "deploymentEnd" TIMESTAMP(3),
    "note" TEXT,
    "retrievalMonths" INTEGER,
    "nextRetrievalOn" DATE,
    "lastVisitOn" DATE,
    "scheduleStatus" "ScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "scheduleVersion" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
);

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
    "scheduleDecisionId" UUID,
    "beforeScheduleOn" DATE,
    "beforeScheduleStatus" "ScheduleStatus",
    "beforeScheduleMonths" INTEGER,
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

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" UUID NOT NULL,
    "deploymentId" UUID,
    "uploadedById" UUID,
    "projectId" UUID,
    "inboxFolder" TEXT,
    "status" "BatchStatus" NOT NULL DEFAULT 'UPLOADING',
    "source" TEXT NOT NULL DEFAULT 'WEB',
    "fileCount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assignedById" UUID,
    "assignedAt" TIMESTAMP(3),
    "heartbeatAt" TIMESTAMP(3),
    "name" TEXT,
    "retrievedOn" DATE,
    "curation" "Curation" NOT NULL DEFAULT 'IN_PROGRESS',
    "completenessConfirmedAt" TIMESTAMP(3),
    "uploadManifestLocked" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "completedById" UUID,
    "archivedAt" TIMESTAMP(3),
    "archivedById" UUID,

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
CREATE TABLE "Media" (
    "id" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "batchId" UUID,
    "eventId" UUID,
    "type" "MediaType" NOT NULL,
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "pcloudFileId" BIGINT,
    "pcloudPath" TEXT,
    "proxyFileId" BIGINT,
    "thumbFileId" BIGINT,
    "proxyPath" TEXT,
    "proxyWidth" INTEGER,
    "proxyHeight" INTEGER,
    "proxySizeBytes" BIGINT,
    "backedUpAt" TIMESTAMP(3),
    "originalFilename" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "mimeType" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "fps" DOUBLE PRECISION,
    "durationSec" DOUBLE PRECISION,
    "videoCodec" TEXT,
    "audioCodec" TEXT,
    "probeJson" JSONB,
    "cameraTimeRaw" TIMESTAMP(3) NOT NULL,
    "cameraTimeSource" "TimeSource" NOT NULL,
    "fileMtime" TIMESTAMP(3),
    "containerTime" TIMESTAMP(3),
    "overlayTime" TIMESTAMP(3),
    "takenAt" TIMESTAMP(3) NOT NULL,
    "appliedOffsetSec" INTEGER NOT NULL DEFAULT 0,
    "timeStatus" "TimeStatus" NOT NULL DEFAULT 'OK',
    "timeNote" TEXT,
    "rating" INTEGER,
    "note" TEXT,
    "overlayCameraName" TEXT,
    "temperatureC" DOUBLE PRECISION,
    "pressureInHg" DOUBLE PRECISION,
    "moonPhase" TEXT,
    "overlayText" TEXT,
    "overlayReadAt" TIMESTAMP(3),
    "sequenceNumber" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaThumbnail" (
    "mediaId" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "contentType" TEXT NOT NULL DEFAULT 'image/jpeg',
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaThumbnail_pkey" PRIMARY KEY ("mediaId")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "batchId" UUID,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "keepBackup" BOOLEAN NOT NULL DEFAULT false,
    "keepBackupAt" TIMESTAMP(3),
    "keepBackupById" UUID,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeCorrection" (
    "id" UUID NOT NULL,
    "deploymentId" UUID NOT NULL,
    "appliedById" UUID NOT NULL,
    "offsetSec" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "anchorMediaId" UUID,
    "anchorTrueTime" TIMESTAMP(3),
    "scope" JSONB NOT NULL,
    "affectedCount" INTEGER NOT NULL,
    "reason" TEXT,
    "revertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Species" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "scientificName" TEXT,
    "commonName" TEXT NOT NULL,
    "rare" BOOLEAN NOT NULL DEFAULT false,
    "alien" BOOLEAN NOT NULL DEFAULT false,
    "taicolId" TEXT,
    "gbifKey" INTEGER,

    CONSTRAINT "Species_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Observation" (
    "id" UUID NOT NULL,
    "eventId" UUID,
    "mediaId" UUID,
    "speciesId" UUID,
    "observationLevel" TEXT NOT NULL DEFAULT 'event',
    "observationType" TEXT NOT NULL DEFAULT 'animal',
    "count" INTEGER,
    "lifeStage" TEXT,
    "sex" TEXT,
    "behavior" TEXT,
    "classificationMethod" TEXT NOT NULL DEFAULT 'human',
    "classificationProb" DOUBLE PRECISION,
    "comments" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaTag" (
    "mediaId" UUID NOT NULL,
    "tagId" UUID NOT NULL,

    CONSTRAINT "MediaTag_pkey" PRIMARY KEY ("mediaId","tagId")
);

-- CreateTable
CREATE TABLE "Album" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Album_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlbumMedia" (
    "albumId" UUID NOT NULL,
    "mediaId" UUID NOT NULL,

    CONSTRAINT "AlbumMedia_pkey" PRIMARY KEY ("albumId","mediaId")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "type" "JobType" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxonCatalog" (
    "id" UUID NOT NULL,
    "taicolId" TEXT NOT NULL,
    "rank" TEXT NOT NULL,
    "scientificName" TEXT NOT NULL,
    "author" TEXT,
    "commonNameZh" TEXT,
    "aliases" TEXT[],
    "className" TEXT,
    "orderName" TEXT,
    "familyName" TEXT,
    "isEndemic" BOOLEAN NOT NULL DEFAULT false,
    "protectedLevel" TEXT,
    "iucn" TEXT,
    "gbifKey" INTEGER,
    "gbifMatch" TEXT,
    "searchKey" TEXT NOT NULL,
    "sourceVersion" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxonCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CloudSync" (
    "id" TEXT NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL,
    "pendingBytes" BIGINT NOT NULL,
    "thresholdBytes" BIGINT NOT NULL,
    "paused" BOOLEAN NOT NULL,

    CONSTRAINT "CloudSync_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxScan" (
    "source" TEXT NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "fileCount" INTEGER NOT NULL,
    "warnings" JSONB NOT NULL,

    CONSTRAINT "InboxScan_pkey" PRIMARY KEY ("source")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "periodFrom" TEXT,
    "periodTo" TEXT,
    "snapshot" JSONB NOT NULL,
    "bodyText" TEXT NOT NULL,
    "chartKeys" TEXT[] DEFAULT ARRAY['overview', 'species', 'monthly', 'hourly', 'speciesTable']::TEXT[],
    "metric" TEXT NOT NULL DEFAULT 'RAI',
    "bodyMd" TEXT,
    "publicToken" TEXT,
    "publicRev" INTEGER NOT NULL DEFAULT 0,
    "publicPayload" JSONB,
    "publicMediaIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publicPublishedAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportItem" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "speciesId" UUID,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "shareUrl" TEXT,
    "pcloudLinkId" BIGINT,

    CONSTRAINT "ReportItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "Camera_projectId_idx" ON "Camera"("projectId");

-- CreateIndex
CREATE INDEX "Deployment_projectId_idx" ON "Deployment"("projectId");

-- CreateIndex
CREATE INDEX "Deployment_cameraId_idx" ON "Deployment"("cameraId");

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

-- CreateIndex
CREATE INDEX "ImportBatch_projectId_status_idx" ON "ImportBatch"("projectId", "status");

-- CreateIndex
CREATE INDEX "ImportBatch_status_heartbeatAt_idx" ON "ImportBatch"("status", "heartbeatAt");

-- CreateIndex
CREATE INDEX "UploadItem_batchId_state_idx" ON "UploadItem"("batchId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "UploadItem_batchId_key_key" ON "UploadItem"("batchId", "key");

-- CreateIndex
CREATE INDEX "InboxFile_batchId_state_idx" ON "InboxFile"("batchId", "state");

-- CreateIndex
CREATE INDEX "InboxFile_source_ref_idx" ON "InboxFile"("source", "ref");

-- CreateIndex
CREATE UNIQUE INDEX "Media_sha256_key" ON "Media"("sha256");

-- CreateIndex
CREATE INDEX "Media_deploymentId_takenAt_idx" ON "Media"("deploymentId", "takenAt");

-- CreateIndex
CREATE INDEX "Media_takenAt_idx" ON "Media"("takenAt");

-- CreateIndex
CREATE INDEX "Media_batchId_idx" ON "Media"("batchId");

-- CreateIndex
CREATE INDEX "Media_timeStatus_idx" ON "Media"("timeStatus");

-- CreateIndex
CREATE INDEX "Event_deploymentId_startAt_idx" ON "Event"("deploymentId", "startAt");

-- CreateIndex
CREATE INDEX "Event_batchId_startAt_idx" ON "Event"("batchId", "startAt");

-- CreateIndex
CREATE INDEX "TimeCorrection_deploymentId_idx" ON "TimeCorrection"("deploymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Species_projectId_commonName_key" ON "Species"("projectId", "commonName");

-- CreateIndex
CREATE UNIQUE INDEX "Species_projectId_taicolId_key" ON "Species"("projectId", "taicolId");

-- CreateIndex
CREATE INDEX "Observation_eventId_idx" ON "Observation"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_projectId_name_key" ON "Tag"("projectId", "name");

-- CreateIndex
CREATE INDEX "Job_status_runAt_idx" ON "Job"("status", "runAt");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "TaxonCatalog_taicolId_key" ON "TaxonCatalog"("taicolId");

-- CreateIndex
CREATE INDEX "TaxonCatalog_scientificName_idx" ON "TaxonCatalog"("scientificName");

-- CreateIndex
CREATE INDEX "TaxonCatalog_commonNameZh_idx" ON "TaxonCatalog"("commonNameZh");

-- CreateIndex
CREATE UNIQUE INDEX "Report_publicToken_key" ON "Report"("publicToken");

-- CreateIndex
CREATE INDEX "Report_projectId_createdAt_idx" ON "Report"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportItem_reportId_sortOrder_idx" ON "ReportItem"("reportId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ReportItem_reportId_mediaId_key" ON "ReportItem"("reportId", "mediaId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Camera" ADD CONSTRAINT "Camera_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_cameraId_fkey" FOREIGN KEY ("cameraId") REFERENCES "Camera"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadItem" ADD CONSTRAINT "UploadItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxFile" ADD CONSTRAINT "InboxFile_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Media" ADD CONSTRAINT "Media_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Media" ADD CONSTRAINT "Media_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Media" ADD CONSTRAINT "Media_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaThumbnail" ADD CONSTRAINT "MediaThumbnail_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCorrection" ADD CONSTRAINT "TimeCorrection_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeCorrection" ADD CONSTRAINT "TimeCorrection_appliedById_fkey" FOREIGN KEY ("appliedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Species" ADD CONSTRAINT "Species_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "Species"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaTag" ADD CONSTRAINT "MediaTag_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaTag" ADD CONSTRAINT "MediaTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Album" ADD CONSTRAINT "Album_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumMedia" ADD CONSTRAINT "AlbumMedia_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumMedia" ADD CONSTRAINT "AlbumMedia_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportItem" ADD CONSTRAINT "ReportItem_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportItem" ADD CONSTRAINT "ReportItem_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Not expressible in schema.prisma: ratings are 1 to 3 stars.
ALTER TABLE "Media" ADD CONSTRAINT "Media_rating_range" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 3));
