import { type Storage, jpegSize, thumbKey } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";

/** Jobs by type and status, plus the latest errors. */
export async function jobSummary(prisma: PrismaClient) {
  const groups = await prisma.job.groupBy({ by: ["type", "status"], _count: true, orderBy: [{ type: "asc" }, { status: "asc" }] });
  const failed = await prisma.job.findMany({
    where: { status: "FAILED" },
    orderBy: { finishedAt: "desc" },
    take: 10,
    select: { mediaId: true, type: true, attempts: true, error: true },
  });
  return { counts: groups.map((g) => ({ type: g.type, status: g.status, count: g._count })), failed };
}

type DerivedJob = "THUMBNAIL" | "PROXY" | "OCR_OVERLAY";

/**
 * Create the jobs a media is missing: THUMBNAIL when there is no thumbnail row, PROXY for videos without a proxy,
 * OCR_OVERLAY when the burned-in strip has never been read. Skips media that already have a QUEUED/RUNNING job
 * of that type. Idempotent.
 */
export async function enqueueMissingDerived(prisma: PrismaClient, deploymentId?: string): Promise<number> {
  const media = await prisma.media.findMany({
    where: {
      deletedAt: null,
      pcloudPath: { not: null },
      ...(deploymentId ? { deploymentId } : {}),
      OR: [{ thumbnail: null }, { type: "VIDEO", proxyPath: null }, { overlayReadAt: null }],
    },
    select: {
      id: true,
      type: true,
      thumbnail: { select: { mediaId: true } },
      proxyPath: true,
      overlayReadAt: true,
      jobs: { select: { type: true, status: true } },
    },
  });
  let created = 0;
  for (const m of media) {
    const open = new Set(m.jobs.filter((j) => j.status === "QUEUED" || j.status === "RUNNING").map((j) => j.type));
    const wanted: DerivedJob[] = [];
    if (!m.thumbnail && !open.has("THUMBNAIL")) wanted.push("THUMBNAIL");
    if (m.type === "VIDEO" && !m.proxyPath && !open.has("PROXY")) wanted.push("PROXY");
    if (!m.overlayReadAt && !open.has("OCR_OVERLAY")) wanted.push("OCR_OVERLAY");
    if (wanted.length === 0) continue;
    await prisma.job.createMany({ data: wanted.map((type) => ({ mediaId: m.id, type })) });
    // Only thumbnails and proxies put a media back to "processing"; a late OCR must not hide a playable video.
    if (wanted.some((t) => t !== "OCR_OVERLAY")) await prisma.media.update({ where: { id: m.id }, data: { status: "PENDING" } });
    created += wanted.length;
  }
  return created;
}

/**
 * One-off: copy thumbnails that still sit in storage (thumbs/xx/<id>.jpg) into MediaThumbnail, and fill in the width
 * and height of rows that have none. A media whose file is gone is left alone (enqueue-missing makes a new one).
 * Idempotent; returns counts.
 */
export async function migrateThumbnailsToDb(
  prisma: PrismaClient,
  storage: Storage,
): Promise<{ moved: number; missing: number; sized: number }> {
  let moved = 0;
  let missing = 0;
  const media = await prisma.media.findMany({ where: { thumbnail: null }, select: { id: true } });
  for (const m of media) {
    const key = thumbKey(m.id);
    if (!(await storage.exists(key))) {
      missing++;
      continue;
    }
    const chunks: Buffer[] = [];
    for await (const c of storage.open(key)) chunks.push(c as Buffer);
    const bytes = Buffer.concat(chunks);
    const size = jpegSize(bytes);
    await prisma.mediaThumbnail.upsert({
      where: { mediaId: m.id },
      create: { mediaId: m.id, bytes, width: size?.width ?? null, height: size?.height ?? null },
      update: {},
    });
    moved++;
  }
  let sized = 0;
  for (const t of await prisma.mediaThumbnail.findMany({ where: { OR: [{ width: null }, { height: null }] }, select: { mediaId: true, bytes: true } })) {
    const size = jpegSize(t.bytes);
    if (!size) continue;
    await prisma.mediaThumbnail.update({ where: { mediaId: t.mediaId }, data: size });
    sized++;
  }
  return { moved, missing, sized };
}

/** Give FAILED jobs a fresh set of attempts. Returns how many were requeued. */
export async function requeueFailed(prisma: PrismaClient): Promise<number> {
  const failed = await prisma.job.findMany({ where: { status: "FAILED" }, select: { id: true, mediaId: true, type: true } });
  if (failed.length === 0) return 0;
  await prisma.job.updateMany({
    where: { id: { in: failed.map((j) => j.id) } },
    data: { status: "QUEUED", attempts: 0, error: null, runAt: new Date(), startedAt: null, finishedAt: null },
  });
  const needsReprocessing = failed.filter((j) => j.type !== "OCR_OVERLAY").map((j) => j.mediaId);
  await prisma.media.updateMany({ where: { id: { in: needsReprocessing } }, data: { status: "PENDING" } });
  return failed.length;
}
