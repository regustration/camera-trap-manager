-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isSuperuser" BOOLEAN NOT NULL DEFAULT false;

-- Bootstrap: accounts that already exist had no system administrator. The earliest one (the person who set
-- the system up) becomes the first, so nobody is locked out of account management. No-op on an empty database.
UPDATE "User" SET "isSuperuser" = true
WHERE "id" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM "User" WHERE "isSuperuser");
