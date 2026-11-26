-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "keepBackup" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "keepBackupAt" TIMESTAMP(3),
ADD COLUMN     "keepBackupById" UUID;

-- AlterTable
ALTER TABLE "Media" ADD COLUMN     "backedUpAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Species" ADD COLUMN     "rare" BOOLEAN NOT NULL DEFAULT false;
