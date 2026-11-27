-- AlterTable
ALTER TABLE "Media" ADD COLUMN     "note" TEXT,
ADD COLUMN     "rating" INTEGER;

-- Stars are 1 to 5 (null = not rated)
ALTER TABLE "Media" ADD CONSTRAINT "Media_rating_range" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 5));
