// Statistics and map data for a project (one endpoint: the map is the same per-deployment numbers with coordinates).
// Needs VIEWER. The arithmetic lives in @ctm/core (stats.ts); this file only fetches and filters.
import { DEFAULT_INDEPENDENCE_MIN, type ProjectStats, type StatsDeployment, batchPeriods, computeStats, localDay, protectedLevel, speciesGroup } from "@ctm/core";
import type { Prisma, PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { dayParam, dayStart, nextDay } from "./dates.ts";

const query = z.object({
  from: dayParam.optional(),
  to: dayParam.optional(),
  deployment: z.uuid().optional(),
  /** Minutes within which records of one species at one deployment count as the same detection. */
  gap: z.coerce.number().int().min(1).max(1440).default(DEFAULT_INDEPENDENCE_MIN),
});

const DAY_MS = 86_400_000;

export interface StatsQuery {
  from?: string;
  to?: string;
  deployment?: string;
  gap: number;
}

/** The numbers behind GET /api/projects/:id/stats; the report feature takes its snapshot from the same function. */
export async function loadProjectStats(prisma: PrismaClient, projectId: string, q: StatsQuery): Promise<ProjectStats> {
  const deps = await prisma.deployment.findMany({
    where: { projectId, ...(q.deployment ? { id: q.deployment } : {}) },
    orderBy: { deploymentStart: "asc" },
    select: {
      id: true,
      timezone: true,
      locationName: true,
      latitude: true,
      longitude: true,
      deploymentStart: true,
      deploymentEnd: true,
      camera: { select: { name: true } },
    },
  });
  const ids = deps.map((d) => d.id);

  // First and last file of each deployment: effort when it has no start/end of its own.
  const span = await prisma.media.groupBy({
    by: ["deploymentId"],
    where: { deletedAt: null, deploymentId: { in: ids } },
    _min: { takenAt: true },
    _max: { takenAt: true },
  });
  const spanOf = new Map(span.map((s) => [s.deploymentId, s]));

  // Cards that brought files. Where a start day was recorded, the days between cards are not working time.
  const cards = await prisma.importBatch.findMany({
    where: { deploymentId: { in: ids }, retrievedOn: { not: null }, media: { some: { deletedAt: null } } },
    orderBy: [{ retrievedOn: "asc" }, { createdAt: "asc" }],
    select: { id: true, deploymentId: true, startedOn: true, retrievedOn: true },
  });
  const periodsOf = (d: (typeof deps)[number]) => {
    const own = cards.filter((c) => c.deploymentId === d.id);
    if (!own.some((c) => c.startedOn)) return undefined;
    return batchPeriods(
      own.map((c) => ({ id: c.id, startedDay: c.startedOn?.toISOString().slice(0, 10) ?? null, retrievedDay: c.retrievedOn!.toISOString().slice(0, 10) })),
      d.deploymentStart ? localDay(d.deploymentStart, d.timezone) : null,
    ).map((p) => ({ from: dayStart(p.fromDay, d.timezone), to: dayStart(p.toDay, d.timezone) }));
  };

  // Files in the period, counted per deployment in its own timezone's days.
  const files = new Map<string, number>();
  if (ids.length) {
    const inPeriod: Prisma.MediaWhereInput =
      q.from || q.to
        ? {
            OR: deps.map((d) => ({
              deploymentId: d.id,
              takenAt: {
                ...(q.from ? { gte: dayStart(q.from, d.timezone) } : {}),
                ...(q.to ? { lt: dayStart(nextDay(q.to), d.timezone) } : {}),
              },
            })),
          }
        : {};
    const counted = await prisma.media.groupBy({
      by: ["deploymentId"],
      where: { deletedAt: null, deploymentId: { in: ids }, ...inPeriod },
      _count: true,
    });
    for (const c of counted) files.set(c.deploymentId, c._count);
  }

  // Events: a coarse window here (timezones move a day's edges by up to ~14 h), exact filtering in computeStats.
  const coarse: Prisma.DateTimeFilter = {
    ...(q.from ? { gte: new Date(Date.parse(`${q.from}T00:00:00Z`) - 2 * DAY_MS) } : {}),
    ...(q.to ? { lt: new Date(Date.parse(`${q.to}T00:00:00Z`) + 3 * DAY_MS) } : {}),
  };
  const events = await prisma.event.findMany({
    where: { deploymentId: { in: ids }, ...(q.from || q.to ? { startAt: coarse } : {}) },
    select: {
      deploymentId: true,
      startAt: true,
      endAt: true,
      observations: { select: { observationType: true, speciesId: true, count: true } },
    },
  });
  const species = await prisma.species.findMany({
    where: { projectId },
    select: { id: true, commonName: true, scientificName: true, alien: true, taicolId: true },
  });
  // Class and conservation level come from the reference list: by its id, else (added by hand) by scientific name.
  const listed = await prisma.taxonCatalog.findMany({
    where: {
      OR: [
        { taicolId: { in: species.flatMap((s) => (s.taicolId ? [s.taicolId] : [])) } },
        { scientificName: { in: species.flatMap((s) => (!s.taicolId && s.scientificName ? [s.scientificName] : [])) } },
      ],
    },
    select: { taicolId: true, scientificName: true, className: true, protectedLevel: true },
  });
  const byId = new Map(listed.map((t) => [t.taicolId, t]));
  const byName = new Map(listed.map((t) => [t.scientificName, t]));
  const marksOf = (s: (typeof species)[number]) => {
    const t = s.taicolId ? byId.get(s.taicolId) : s.scientificName ? byName.get(s.scientificName) : undefined;
    return { group: speciesGroup(t?.className), protectedLevel: protectedLevel(t?.protectedLevel) };
  };

  const statsDeployments: StatsDeployment[] = deps.map((d) => ({
    id: d.id,
    cameraName: d.camera.name,
    locationName: d.locationName,
    latitude: d.latitude,
    longitude: d.longitude,
    timezone: d.timezone,
    start: d.deploymentStart,
    end: d.deploymentEnd,
    periods: periodsOf(d),
    firstMedia: spanOf.get(d.id)?._min.takenAt ?? null,
    lastMedia: spanOf.get(d.id)?._max.takenAt ?? null,
    files: files.get(d.id) ?? 0,
  }));

  return computeStats({
    deployments: statsDeployments,
    events: events.map((e) => ({
      deploymentId: e.deploymentId,
      startAt: e.startAt,
      endAt: e.endAt,
      observations: e.observations.map((o) => ({ type: o.observationType, speciesId: o.speciesId, count: o.count })),
    })),
    species: new Map(species.map((s) => [s.id, { name: s.commonName, scientificName: s.scientificName, alien: s.alien, ...marksOf(s) }])),
    from: q.from,
    to: q.to,
    independenceMin: q.gap,
  });
}

export function registerStatsRoutes(app: FastifyInstance, prisma: PrismaClient) {
  app.get<{ Params: { id: string } }>("/api/projects/:id/stats", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const parsed = query.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    }
    const q = parsed.data;
    if (q.from && q.to && q.from > q.to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });

    return loadProjectStats(prisma, req.params.id, q);
  });
}
