// The one place that turns the search / events / export filters into a database query, so the files list, the event
// cards and the event record sheet all answer the same question for the same filters (P10, used again by P12).
//
// Dates are DAYS in each deployment's own timezone ("2026-07-22" = that calendar day where the camera stood),
// not UTC days: a night clip at 23:30 local belongs to the 22nd even though it is the 22nd 15:30 UTC.
import type { Prisma, PrismaClient } from "@ctm/db";
import { overlayNameMatches } from "@ctm/core";
import { z } from "zod";
import { dayParam as day, dayStart, nextDay } from "./dates.ts";

export const filterShape = {
  deployment: z.uuid().optional(),
  camera: z.uuid().optional(),
  batch: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  // one species id or several separated by commas: a file matches when any of them was recorded
  species: z.string().transform((s) => s.split(",")).pipe(z.array(z.uuid()).max(200)).optional(),
  type: z.enum(["animal", "human", "vehicle", "blank", "unknown", "unclassified"]).optional(),
  tagged: z.enum(["tagged", "untagged"]).optional(),
  status: z.enum(["OK", "SUSPECT", "CORRECTED", "NAME_MISMATCH"]).optional(),
  // matches the file name or the note a person wrote on the file
  q: z.string().trim().max(100).optional(),
  // at least this many stars (so 3 finds the 3s only; 1 finds all rated files)
  minRating: z.coerce.number().int().min(1).max(3).optional(),
};
export const filterSchema = z.object(filterShape);
export type MediaFilter = z.infer<typeof filterSchema>;

/** Prisma hands "contains" to LIKE unescaped: a typed % or _ (IMG_0022!) would act as a wildcard. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export type SearchScope = {
  where: Prisma.MediaWhereInput;
  info: Map<string, { id: string; timezone: string; locationName: string | null; camera: { name: string } }>;
  /** The camera a file or event was taken with: its card's own, else the deployment's. */
  cameraOf: (deploymentId: string, batchId: string | null) => { name: string; overlayName: string | null };
  deploymentIds: string[];
};

/** Only this project's deployments take part, so an id from another project simply matches nothing. */
export async function mediaScope(prisma: PrismaClient, projectId: string, f: MediaFilter): Promise<SearchScope> {
  const deployments = await prisma.deployment.findMany({
    where: {
      projectId,
      ...(f.deployment ? { id: f.deployment } : {}),
      ...(f.camera ? { OR: [{ cameraId: f.camera }, { batches: { some: { cameraId: f.camera } } }] } : {}),
    },
    select: { id: true, timezone: true, locationName: true, camera: { select: { name: true, overlayName: true } } },
  });
  const info = new Map(deployments.map((d) => [d.id, d]));
  const own = await prisma.importBatch.findMany({
    where: { deploymentId: { in: deployments.map((d) => d.id) }, cameraId: { not: null } },
    select: { id: true, camera: { select: { name: true, overlayName: true } } },
  });
  const batchCamera = new Map(own.map((b) => [b.id, b.camera!]));
  const cameraOf: SearchScope["cameraOf"] = (deploymentId, batchId) => (batchId ? batchCamera.get(batchId) : undefined) ?? info.get(deploymentId)!.camera;

  const and: Prisma.MediaWhereInput[] = [];
  if (f.camera) {
    and.push({
      OR: [
        { batch: { cameraId: f.camera } },
        { deployment: { cameraId: f.camera }, OR: [{ batchId: null }, { batch: { cameraId: null } }] },
      ],
    });
  }
  if (f.from || f.to) {
    and.push({
      OR: deployments.map((d) => ({
        deploymentId: d.id,
        takenAt: {
          ...(f.from ? { gte: dayStart(f.from, d.timezone) } : {}),
          ...(f.to ? { lt: dayStart(nextDay(f.to), d.timezone) } : {}),
        },
      })),
    });
  }
  if (f.species || f.type) {
    and.push({
      event: {
        observations: {
          some: {
            ...(f.species ? { speciesId: { in: f.species } } : {}),
            ...(f.type ? { observationType: f.type } : {}),
          },
        },
      },
    });
  }
  // "Tagged" means something other than the placeholder "unclassified" was recorded (same rule as the events tab).
  const hasRealTag: Prisma.MediaWhereInput = {
    event: { observations: { some: { observationType: { not: "unclassified" } } } },
  };
  if (f.tagged === "tagged") and.push(hasRealTag);
  if (f.tagged === "untagged") and.push({ NOT: hasRealTag });
  if (f.status === "NAME_MISMATCH") {
    const names = await prisma.media.groupBy({
      by: ["deploymentId", "batchId", "overlayCameraName"],
      where: { deletedAt: null, deploymentId: { in: deployments.map((d) => d.id) }, overlayCameraName: { not: null } },
    });
    const wrong = names.filter((row) => overlayNameMatches(row.overlayCameraName, cameraOf(row.deploymentId, row.batchId).overlayName) === false)
      .map((row) => ({ deploymentId: row.deploymentId, batchId: row.batchId, overlayCameraName: row.overlayCameraName }));
    // an empty OR nested in AND is dropped by Prisma, which would list every file
    and.push(wrong.length ? { OR: wrong } : { id: { in: [] } });
  }

  const where: Prisma.MediaWhereInput = {
    deletedAt: null,
    deploymentId: { in: deployments.map((d) => d.id) },
    ...(f.batch ? { batchId: f.batch } : {}), // a batch of another project matches nothing: the deployments above are this project only
    ...(f.status && f.status !== "NAME_MISMATCH" ? { timeStatus: f.status } : {}),
    ...(f.q
      ? {
          OR: [
            { originalFilename: { contains: escapeLike(f.q), mode: "insensitive" } },
            { note: { contains: escapeLike(f.q), mode: "insensitive" } },
          ],
        }
      : {}),
    ...(f.minRating ? { rating: { gte: f.minRating } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
  return { where, info, cameraOf, deploymentIds: deployments.map((d) => d.id) };
}
