import { batchName, batchStartDay, localDay, uniqueBatchName } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";

/** Batches of a deployment that are archived: their data is locked and must not be regrouped or corrected. */
export async function archivedBatchIds(prisma: Pick<PrismaClient, "importBatch">, deploymentId: string): Promise<string[]> {
  const rows = await prisma.importBatch.findMany({ where: { deploymentId, curation: "ARCHIVED" }, select: { id: true } });
  return rows.map((r) => r.id);
}

/**
 * How many files of archived batches a time correction with this raw-time scope (both ends optional) would touch.
 * Raw wall-clock times are what a correction's scope is expressed in.
 */
export async function archivedMediaInScope(
  prisma: PrismaClient,
  deploymentId: string,
  scope: { rawFrom: Date | null; rawTo: Date | null },
): Promise<number> {
  const archived = await archivedBatchIds(prisma, deploymentId);
  if (!archived.length) return 0;
  return prisma.media.count({
    where: {
      batchId: { in: archived },
      deletedAt: null,
      cameraTimeRaw: {
        ...(scope.rawFrom ? { gte: scope.rawFrom } : {}),
        ...(scope.rawTo ? { lte: scope.rawTo } : {}),
      },
    },
  });
}

/** A `@db.Date` column comes back as midnight UTC of that day. */
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Batches taken with this camera: their own, else (older batches) the deployment's. */
export const batchesOfCamera = (cameraId: string) => ({ OR: [{ cameraId }, { cameraId: null, deployment: { cameraId } }] });

/**
 * What a new card of a deployment most likely was: set out the day the previous card was collected (else the
 * deployment start), with the same camera (else the deployment's). Only cards that brought files count.
 */
export async function batchDefaults(
  prisma: Pick<PrismaClient, "importBatch" | "deployment">,
  deploymentId: string,
  retrievedDay?: string | null,
): Promise<{ startedOn: string | null; cameraId: string; previousName: string | null }> {
  const [dep, previous] = await Promise.all([
    prisma.deployment.findUniqueOrThrow({ where: { id: deploymentId }, select: { cameraId: true, timezone: true, deploymentStart: true } }),
    prisma.importBatch.findFirst({
      where: {
        deploymentId,
        retrievedOn: { not: null, ...(retrievedDay ? { lte: new Date(`${retrievedDay}T00:00:00Z`) } : {}) },
        media: { some: { deletedAt: null } },
      },
      orderBy: [{ retrievedOn: "desc" }, { createdAt: "desc" }],
      select: { name: true, retrievedOn: true, cameraId: true },
    }),
  ]);
  const start = previous?.retrievedOn ? dayOf(previous.retrievedOn) : dep.deploymentStart ? localDay(dep.deploymentStart, dep.timezone) : null;
  return {
    startedOn: start && retrievedDay && start > retrievedDay ? null : start,
    cameraId: previous?.cameraId ?? dep.cameraId,
    previousName: previous?.name ?? null,
  };
}

/**
 * Give a batch its collection day and its name ("YYYYMMDD-MMDD", unique per camera), once its deployment is known
 * and its files are in. Never renames: a name that is already there stays, so an archived batch cannot change by itself.
 * The collection day defaults to today in the deployment's timezone; a person can change it later.
 */
export async function ensureBatchName(prisma: PrismaClient, batchId: string, now = new Date()): Promise<string | null> {
  const batch = await prisma.importBatch.findUniqueOrThrow({
    where: { id: batchId },
    include: { deployment: { select: { id: true, cameraId: true, timezone: true, deploymentStart: true } } },
  });
  const dep = batch.deployment;
  if (!dep) return null; // not assigned yet: nothing to name
  if (batch.name && batch.retrievedOn) return batch.name;

  const retrievedDay = batch.retrievedOn ? dayOf(batch.retrievedOn) : localDay(now, dep.timezone);
  const cameraId = batch.cameraId ?? dep.cameraId;
  const name =
    batch.name ??
    (await (async () => {
      const [previous, first, sameCamera] = await Promise.all([
        prisma.importBatch.findFirst({
          where: { deploymentId: dep.id, id: { not: batch.id }, retrievedOn: { not: null, lt: new Date(`${retrievedDay}T00:00:00Z`) } },
          orderBy: [{ retrievedOn: "desc" }, { createdAt: "desc" }],
          select: { retrievedOn: true },
        }),
        prisma.media.aggregate({ where: { batchId: batch.id, deletedAt: null }, _min: { takenAt: true } }),
        prisma.importBatch.findMany({
          where: { id: { not: batch.id }, name: { not: null }, ...batchesOfCamera(cameraId) },
          select: { name: true },
        }),
      ]);
      const base = batchName(
        batch.startedOn ? dayOf(batch.startedOn) : batchStartDay({
          previousRetrievedDay: previous?.retrievedOn ? dayOf(previous.retrievedOn) : null,
          deploymentStartDay: dep.deploymentStart ? localDay(dep.deploymentStart, dep.timezone) : null,
          firstMediaDay: first._min.takenAt ? localDay(first._min.takenAt, dep.timezone) : null,
          retrievedDay,
        }),
        retrievedDay,
      );
      return uniqueBatchName(base, new Set(sameCamera.map((b) => b.name!)));
    })());
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: { name, retrievedOn: batch.retrievedOn ?? new Date(`${retrievedDay}T00:00:00Z`) },
  });
  return name;
}
