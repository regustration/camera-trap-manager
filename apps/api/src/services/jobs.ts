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
 * Create the jobs a media is missing: THUMBNAIL when there is no thumbnail, PROXY for videos without a proxy,
 * OCR_OVERLAY when the burned-in strip has never been read. Skips media that already have a QUEUED/RUNNING job
 * of that type. Idempotent.
 */
export async function enqueueMissingDerived(prisma: PrismaClient, deploymentId?: string): Promise<number> {
  const media = await prisma.media.findMany({
    where: {
      deletedAt: null,
      pcloudPath: { not: null },
      ...(deploymentId ? { deploymentId } : {}),
      OR: [{ thumbPath: null }, { type: "VIDEO", proxyPath: null }, { overlayReadAt: null }],
    },
    select: {
      id: true,
      type: true,
      thumbPath: true,
      proxyPath: true,
      overlayReadAt: true,
      jobs: { select: { type: true, status: true } },
    },
  });
  let created = 0;
  for (const m of media) {
    const open = new Set(m.jobs.filter((j) => j.status === "QUEUED" || j.status === "RUNNING").map((j) => j.type));
    const wanted: DerivedJob[] = [];
    if (!m.thumbPath && !open.has("THUMBNAIL")) wanted.push("THUMBNAIL");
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
