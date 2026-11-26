-- CreateTable
CREATE TABLE "TaxonCatalog" (
    "id" UUID NOT NULL,
    "taicolId" TEXT NOT NULL,
    "rank" TEXT NOT NULL,
    "scientificName" TEXT NOT NULL,
    "author" TEXT,
    "commonNameZh" TEXT,
    "aliases" TEXT[],
    "className" TEXT,
    "orderName" TEXT,
    "familyName" TEXT,
    "isEndemic" BOOLEAN NOT NULL DEFAULT false,
    "protectedLevel" TEXT,
    "iucn" TEXT,
    "gbifKey" INTEGER,
    "gbifMatch" TEXT,
    "searchKey" TEXT NOT NULL,
    "sourceVersion" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxonCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaxonCatalog_taicolId_key" ON "TaxonCatalog"("taicolId");

-- CreateIndex
CREATE INDEX "TaxonCatalog_scientificName_idx" ON "TaxonCatalog"("scientificName");

-- CreateIndex
CREATE INDEX "TaxonCatalog_commonNameZh_idx" ON "TaxonCatalog"("commonNameZh");
