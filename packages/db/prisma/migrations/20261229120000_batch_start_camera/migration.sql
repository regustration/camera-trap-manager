-- A batch records its own placement: the day the camera was set out and which camera it was (both optional:
-- older batches keep falling back to the deployment).
ALTER TABLE "ImportBatch" ADD COLUMN "startedOn" DATE;
ALTER TABLE "ImportBatch" ADD COLUMN "cameraId" UUID;
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_cameraId_fkey" FOREIGN KEY ("cameraId") REFERENCES "Camera"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ImportBatch_cameraId_idx" ON "ImportBatch"("cameraId");
