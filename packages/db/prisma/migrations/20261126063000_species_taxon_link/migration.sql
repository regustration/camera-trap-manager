-- AlterTable
ALTER TABLE "Species" ADD COLUMN     "gbifKey" INTEGER,
ADD COLUMN     "taicolId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Species_projectId_taicolId_key" ON "Species"("projectId", "taicolId");
