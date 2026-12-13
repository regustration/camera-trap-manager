-- Which abundance index a report shows (RAI or OI). Existing reports keep RAI.
ALTER TABLE "Report" ADD COLUMN "metric" TEXT NOT NULL DEFAULT 'RAI';
