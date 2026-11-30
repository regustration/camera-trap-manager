-- CreateTable
CREATE TABLE "MediaThumbnail" (
    "mediaId" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,
    "contentType" TEXT NOT NULL DEFAULT 'image/jpeg',
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaThumbnail_pkey" PRIMARY KEY ("mediaId")
);

-- AddForeignKey
ALTER TABLE "MediaThumbnail" ADD CONSTRAINT "MediaThumbnail_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;
