-- Stars go from five levels to three. Existing ratings are folded: 1-2 -> 1, 3-4 -> 2, 5 -> 3.
ALTER TABLE "Media" DROP CONSTRAINT "Media_rating_range";

UPDATE "Media"
SET "rating" = CASE WHEN "rating" <= 2 THEN 1 WHEN "rating" <= 4 THEN 2 ELSE 3 END
WHERE "rating" IS NOT NULL;

ALTER TABLE "Media" ADD CONSTRAINT "Media_rating_range" CHECK ("rating" IS NULL OR ("rating" BETWEEN 1 AND 3));
