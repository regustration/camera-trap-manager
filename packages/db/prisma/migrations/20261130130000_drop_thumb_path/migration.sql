-- The thumbnail lives in "MediaThumbnail"; its row is the only record that one exists.
ALTER TABLE "Media" DROP COLUMN "thumbPath";
