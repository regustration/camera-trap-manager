ALTER TABLE "FieldVisit"
  ADD COLUMN "scheduleDecisionId" UUID,
  ADD COLUMN "beforeScheduleOn" DATE,
  ADD COLUMN "beforeScheduleStatus" "ScheduleStatus",
  ADD COLUMN "beforeScheduleMonths" INTEGER;

ALTER TABLE "ImportBatch"
  ADD COLUMN "completenessConfirmedAt" TIMESTAMP(3),
  ADD COLUMN "uploadManifestLocked" BOOLEAN NOT NULL DEFAULT false;

UPDATE "ImportBatch" b SET "uploadManifestLocked" = true
WHERE b.source = 'WEB' AND EXISTS (SELECT 1 FROM "UploadItem" i WHERE i."batchId" = b.id);
