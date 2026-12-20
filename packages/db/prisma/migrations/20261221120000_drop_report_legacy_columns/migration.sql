-- The Notion publish and the "hide site names" option are gone; nothing reads or writes these any more.
ALTER TABLE "Report" DROP COLUMN "status",
  DROP COLUMN "error",
  DROP COLUMN "publishedAt",
  DROP COLUMN "notionPageId",
  DROP COLUMN "notionUrl",
  DROP COLUMN "anonymizeSites";

ALTER TABLE "ReportItem" DROP COLUMN "notionUploadId";

DROP TYPE "ReportStatus";
