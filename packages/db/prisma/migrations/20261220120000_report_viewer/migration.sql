-- Report website: markdown body, public token and the frozen payload readers get (see docs/report-viewer-design.md).
ALTER TABLE "Report" ADD COLUMN "bodyMd" TEXT;
ALTER TABLE "Report" ADD COLUMN "anonymizeSites" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Report" ADD COLUMN "publicToken" TEXT;
ALTER TABLE "Report" ADD COLUMN "publicRev" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Report" ADD COLUMN "publicPayload" JSONB;
ALTER TABLE "Report" ADD COLUMN "publicMediaIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Report" ADD COLUMN "publicPublishedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Report_publicToken_key" ON "Report"("publicToken");
