-- Alien (non-native) species flag. The three animals cameras record most often are marked from the start:
-- domestic cat, domestic dog and white-rumped shama (matched by scientific name, or by plain name when there is none).
ALTER TABLE "Species" ADD COLUMN "alien" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Species" SET "alien" = true
WHERE lower("scientificName") IN ('felis catus', 'canis familiaris', 'canis lupus familiaris', 'canis lupus', 'copsychus malabaricus')
   OR (coalesce(trim("scientificName"), '') = '' AND "commonName" IN ('貓', '家貓', '犬', '家犬', '狗', '家狗', '白腰鵲鴝'));
