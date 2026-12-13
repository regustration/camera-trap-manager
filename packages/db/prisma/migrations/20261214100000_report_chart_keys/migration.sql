-- Which charts a report shows. Existing reports keep showing all of them.
ALTER TABLE "Report" ADD COLUMN "chartKeys" TEXT[] DEFAULT ARRAY['overview', 'species', 'monthly', 'hourly', 'speciesTable']::TEXT[];
