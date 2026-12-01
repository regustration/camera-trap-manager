-- CreateEnum
CREATE TYPE "Curation" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "ImportBatch" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" UUID,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "completedById" UUID,
ADD COLUMN     "curation" "Curation" NOT NULL DEFAULT 'IN_PROGRESS',
ADD COLUMN     "name" TEXT,
ADD COLUMN     "retrievedOn" DATE;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "batchId" UUID;

-- CreateIndex
CREATE INDEX "Event_batchId_startAt_idx" ON "Event"("batchId", "startAt");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill 1: media that never had a batch (CLI imports before batches existed) get one "(未分批)" batch per deployment.
INSERT INTO "ImportBatch" ("id", "deploymentId", "projectId", "status", "source", "fileCount", "note", "createdAt")
SELECT gen_random_uuid(), m."deploymentId", d."projectId", 'DONE', 'MIGRATION', count(*)::int, '（未分批）', now()
FROM "Media" m JOIN "Deployment" d ON d."id" = m."deploymentId"
WHERE m."batchId" IS NULL
GROUP BY m."deploymentId", d."projectId";

UPDATE "Media" m SET "batchId" = b."id"
FROM "ImportBatch" b
WHERE m."batchId" IS NULL AND b."deploymentId" = m."deploymentId" AND b."source" = 'MIGRATION';

-- Backfill 2: the collection day of an existing batch = the local day of its last file (or the day it was created).
UPDATE "ImportBatch" b SET "retrievedOn" = sub."day"
FROM (
  SELECT m."batchId" AS "id", (max(m."takenAt") AT TIME ZONE 'UTC' AT TIME ZONE dep."timezone")::date AS "day"
  FROM "Media" m JOIN "Deployment" dep ON dep."id" = m."deploymentId"
  WHERE m."batchId" IS NOT NULL
  GROUP BY m."batchId", dep."timezone"
) sub
WHERE sub."id" = b."id";

UPDATE "ImportBatch" SET "retrievedOn" = "createdAt"::date WHERE "retrievedOn" IS NULL AND "deploymentId" IS NOT NULL;

-- Backfill 3: names "YYYYMMDD-MMDD". Start day = the previous batch's collection day on the same deployment,
-- else the deployment start, else the first file; a start after the collection day falls back to the first file.
WITH ordered AS (
  SELECT b."id", dep."cameraId", b."retrievedOn" AS "r",
    lag(b."retrievedOn") OVER (PARTITION BY b."deploymentId" ORDER BY b."retrievedOn", b."createdAt", b."id") AS "prev",
    (dep."deploymentStart" AT TIME ZONE 'UTC' AT TIME ZONE dep."timezone")::date AS "depStart",
    (SELECT (min(m."takenAt") AT TIME ZONE 'UTC' AT TIME ZONE dep."timezone")::date FROM "Media" m WHERE m."batchId" = b."id") AS "firstMedia"
  FROM "ImportBatch" b JOIN "Deployment" dep ON dep."id" = b."deploymentId"
  WHERE b."retrievedOn" IS NOT NULL
), named AS (
  SELECT "id", "cameraId", "r",
    to_char(
      CASE WHEN COALESCE("prev", "depStart", "firstMedia", "r") > "r" THEN COALESCE("firstMedia", "r")
           ELSE COALESCE("prev", "depStart", "firstMedia", "r") END,
      'YYYYMMDD') || '-' || to_char("r", 'MMDD') AS "base"
  FROM ordered
), numbered AS (
  SELECT "id", "base", row_number() OVER (PARTITION BY "cameraId", "base" ORDER BY "r", "id") AS "n" FROM named
)
UPDATE "ImportBatch" b SET "name" = CASE WHEN n."n" = 1 THEN n."base" ELSE n."base" || '-' || n."n" END
FROM numbered n WHERE n."id" = b."id";

-- Backfill 4: an existing event belongs to the batch most of its media came from.
UPDATE "Event" e SET "batchId" = (
  SELECT m."batchId" FROM "Media" m WHERE m."eventId" = e."id" AND m."batchId" IS NOT NULL
  GROUP BY m."batchId" ORDER BY count(*) DESC, m."batchId" LIMIT 1
);
