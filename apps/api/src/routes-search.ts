// Project-wide media search: filter by camera / deployment, date range, species, tagging state, time status and
// file name, newest first, with paging. Needs VIEWER.
//
// Dates are DAYS in each deployment's own timezone ("2026-07-22" = that calendar day where the camera stood),
// not UTC days: a night clip at 23:30 local belongs to the 22nd even though it is the 22nd 15:30 UTC.
import type { Prisma, PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { dayParam as day, dayStart, nextDay } from "./dates.ts";


const query = z.object({
  deployment: z.uuid().optional(),
  camera: z.uuid().optional(),
  batch: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  species: z.uuid().optional(),
  type: z.enum(["animal", "human", "vehicle", "blank", "unknown", "unclassified"]).optional(),
  tagged: z.enum(["tagged", "untagged"]).optional(),
  status: z.enum(["OK", "SUSPECT", "CORRECTED"]).optional(),
  // matches the file name or the note a person wrote on the file
  q: z.string().trim().max(100).optional(),
  // at least this many stars (so 4 finds the 4s and 5s)
  minRating: z.coerce.number().int().min(1).max(5).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

/** Prisma hands "contains" to LIKE unescaped: a typed % or _ (IMG_0022!) would act as a wildcard. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);


export function registerSearchRoutes(app: FastifyInstance, prisma: PrismaClient) {
  app.get<{ Params: { id: string } }>("/api/projects/:id/media", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const parsed = query.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    }
    const f = parsed.data;
    if (f.from && f.to && f.from > f.to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });

    // Only this project's deployments, so a camera/deployment id from another project simply matches nothing.
    const deployments = await prisma.deployment.findMany({
      where: {
        projectId: req.params.id,
        ...(f.deployment ? { id: f.deployment } : {}),
        ...(f.camera ? { cameraId: f.camera } : {}),
      },
      select: { id: true, timezone: true, locationName: true, camera: { select: { name: true } } },
    });
    const info = new Map(deployments.map((d) => [d.id, d]));

    const and: Prisma.MediaWhereInput[] = [];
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
              ...(f.species ? { speciesId: f.species } : {}),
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

    const where: Prisma.MediaWhereInput = {
      deletedAt: null,
      deploymentId: { in: deployments.map((d) => d.id) },
      ...(f.batch ? { batchId: f.batch } : {}), // a batch of another project simply matches nothing: the deployments above are this project only
      ...(f.status ? { timeStatus: f.status } : {}),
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

    const [total, rows] = await Promise.all([
      prisma.media.count({ where }),
      prisma.media.findMany({
        where,
        orderBy: [{ takenAt: f.order }, { id: f.order }],
        skip: f.offset,
        take: f.limit,
        select: {
          id: true,
          deploymentId: true,
          originalFilename: true,
          type: true,
          takenAt: true,
          timeStatus: true,
          durationSec: true,
          sizeBytes: true,
          height: true,
          status: true,
          thumbnail: { select: { mediaId: true } },
          proxyPath: true,
          proxyHeight: true,
          proxySizeBytes: true,
          rating: true,
          note: true,
          event: {
            select: {
              observations: {
                orderBy: { createdAt: "asc" },
                select: { observationType: true, count: true, species: { select: { commonName: true } } },
              },
            },
          },
        },
      }),
    ]);

    return {
      total,
      offset: f.offset,
      items: rows.map((m) => {
        const d = info.get(m.deploymentId)!;
        return {
          id: m.id,
          originalFilename: m.originalFilename,
          type: m.type,
          takenAt: m.takenAt,
          timeStatus: m.timeStatus,
          durationSec: m.durationSec,
          sizeBytes: Number(m.sizeBytes),
          height: m.height,
          status: m.status,
          hasThumb: m.thumbnail !== null,
          hasProxy: m.proxyPath !== null,
          proxyHeight: m.proxyHeight,
          proxySizeBytes: m.proxySizeBytes === null ? null : Number(m.proxySizeBytes),
          rating: m.rating,
          note: m.note,
          deploymentId: m.deploymentId,
          cameraName: d.camera.name,
          locationName: d.locationName,
          timezone: d.timezone,
          observations: (m.event?.observations ?? []).map((o) => ({
            type: o.observationType,
            speciesName: o.species?.commonName ?? null,
            count: o.count,
          })),
        };
      }),
    };
  });
}
