// Events as cards (P10): the same filters as the media search, answered one event at a time.
//
//   GET /api/projects/:id/event-cards?deployment=&batch=&q=&tagged=&from=&to=&…&limit=&offset=
//
// An event is listed when at least one of its files passes the filters, and then it is listed whole: a file name
// that hits one clip of an event shows the full event once, with the matching clips marked. Order and paging are on
// events (newest first, id as the tie-break), and the per-event summary is read only for the page being returned.
// A card is a summary only (counts, best star and backup state are worked out over the whole event). The files of one
// event are fetched a page at a time by GET /api/projects/:id/event-cards/:eventId/files, when the preview is opened.
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { filterShape, mediaScope } from "./search-filter.ts";

const query = z.object({
  ...filterShape,
  order: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const FILES_PAGE = 50;
const filesQuery = z.object({
  ...filterShape,
  limit: z.coerce.number().int().min(1).max(100).default(FILES_PAGE),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  /** Open the page that holds this file (a file the search hit). */
  focus: z.uuid().optional(),
});

export function registerEventCardRoutes(app: FastifyInstance, prisma: PrismaClient) {
  app.get<{ Params: { id: string } }>("/api/projects/:id/event-cards", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const parsed = query.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    const { order, limit, offset, ...f } = parsed.data;
    if (f.from && f.to && f.from > f.to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });

    const { where, info, cameraOf, deploymentIds } = await mediaScope(prisma, req.params.id, f);
    const eventWhere = { deploymentId: { in: deploymentIds }, media: { some: where } };
    const [total, events] = await Promise.all([
      prisma.event.count({ where: eventWhere }),
      prisma.event.findMany({
        where: eventWhere,
        orderBy: [{ startAt: order }, { id: order }],
        skip: offset,
        take: limit,
        select: {
          id: true,
          deploymentId: true,
          batchId: true,
          startAt: true,
          endAt: true,
          keepBackup: true,
          batch: { select: { name: true, curation: true } },
          observations: {
            orderBy: { createdAt: "asc" },
            select: { observationType: true, count: true, species: { select: { commonName: true } } },
          },
          media: {
            where: { deletedAt: null },
            orderBy: [{ takenAt: "asc" }, { id: "asc" }],
            take: 1,
            select: {
              id: true,
              thumbnail: { select: { mediaId: true } },
            },
          },
        },
      }),
    ]);

    // Which files of these events passed the filters (the rest are shown as part of the event only).
    const ids = events.map((e) => e.id);
    const pageWhere = { eventId: { in: ids }, deletedAt: null };
    const hitWhere = { AND: [where, pageWhere] };
    const [counts, missingBackups, hitCounts, firsts] = await Promise.all([
      prisma.media.groupBy({ by: ["eventId", "type"], where: pageWhere, _count: true, _max: { rating: true }, _sum: { durationSec: true } }),
      prisma.media.groupBy({ by: ["eventId"], where: { ...pageWhere, backedUpAt: null }, _count: true }),
      prisma.media.groupBy({ by: ["eventId"], where: hitWhere, _count: true }),
      Promise.all(events.map(async (e) => {
        const [thumb, hit] = await Promise.all([
          prisma.media.findFirst({ where: { eventId: e.id, deletedAt: null, thumbnail: { isNot: null } }, orderBy: [{ takenAt: "asc" }, { id: "asc" }], select: { id: true, thumbnail: { select: { mediaId: true } } } }),
          prisma.media.findFirst({ where: { AND: [where, { eventId: e.id }] }, orderBy: [{ takenAt: "asc" }, { id: "asc" }], select: { id: true } }),
        ]);
        return { id: e.id, thumb, hit };
      })),
    ]);
    const firstById = new Map(firsts.map((x) => [x.id, x]));
    const hitsById = new Map(hitCounts.map((x) => [x.eventId, x._count]));
    const unbacked = new Set(missingBackups.map((x) => x.eventId));

    return {
      total,
      offset,
      items: events.map((e) => {
        const d = info.get(e.deploymentId)!;
        const rows = counts.filter((c) => c.eventId === e.id);
        const videos = rows.find((c) => c.type === "VIDEO")?._count ?? 0;
        const fileCount = rows.reduce((n, c) => n + c._count, 0);
        const stars = rows.map((c) => c._max.rating ?? 0);
        const duration = rows.reduce((n, c) => n + (c._sum.durationSec ?? 0), 0);
        const real = e.observations.filter((o) => o.observationType !== "unclassified");
        const first = firstById.get(e.id);
        const preview = first?.thumb ?? e.media[0] ?? null;
        return {
          id: e.id,
          deploymentId: e.deploymentId,
          batchId: e.batchId,
          batchName: e.batch?.name ?? null,
          archived: e.batch?.curation === "ARCHIVED",
          cameraName: cameraOf(e.deploymentId, e.batchId).name,
          locationName: d.locationName,
          timezone: d.timezone,
          startAt: e.startAt,
          endAt: e.endAt,
          fileCount,
          videoCount: videos,
          photoCount: fileCount - videos,
          /** All its files' lengths added up (not the time from first to last); null when none has one. */
          durationSec: duration || null,
          maxRating: stars.length ? Math.max(...stars) || null : null,
          tagged: real.length > 0,
          observations: real.map((o) => ({ type: o.observationType, speciesName: o.species?.commonName ?? null, count: o.count })),
          keepBackup: e.keepBackup,
          // "備份中" until every original of a flagged event has its second copy
          backup: !e.keepBackup ? null : !unbacked.has(e.id) ? ("done" as const) : ("pending" as const),
          previewMediaId: preview?.id ?? null,
          previewHasThumb: preview?.thumbnail != null,
          matchedCount: hitsById.get(e.id) ?? 0,
          /** The first file that passed the filters: the preview opens on the page that holds it. */
          firstHitId: first?.hit?.id ?? null,
        };
      }),
    };
  });

  app.get<{ Params: { id: string; eventId: string } }>("/api/projects/:id/event-cards/:eventId/files", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const parsed = filesQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    const { limit, focus, ...rest } = parsed.data;
    let { offset } = rest;
    const { offset: _o, ...f } = rest;
    const { where, deploymentIds } = await mediaScope(prisma, req.params.id, f);
    // only an event of this project can be read, whatever id is given
    const event = await prisma.event.findFirst({ where: { id: req.params.eventId, deploymentId: { in: deploymentIds } }, select: { id: true } });
    if (!event) return reply.code(404).send({ error: "not_found", message: "找不到這個事件" });
    const inEvent = { eventId: event.id, deletedAt: null };
    if (focus) {
      const at = await prisma.media.findFirst({ where: { id: focus, ...inEvent }, select: { id: true, takenAt: true } });
      if (at) {
        const before = await prisma.media.count({
          where: { ...inEvent, OR: [{ takenAt: { lt: at.takenAt } }, { takenAt: at.takenAt, id: { lt: at.id } }] },
        });
        offset = Math.floor(before / limit) * limit;
      }
    }
    const [total, rows] = await Promise.all([
      prisma.media.count({ where: inEvent }),
      prisma.media.findMany({
        where: inEvent,
        orderBy: [{ takenAt: "asc" }, { id: "asc" }],
        skip: offset,
        take: limit,
        select: {
          id: true, type: true, originalFilename: true, takenAt: true, durationSec: true, rating: true, note: true,
          proxyPath: true, proxyHeight: true, proxySizeBytes: true, height: true, sizeBytes: true, status: true,
          thumbnail: { select: { mediaId: true } },
        },
      }),
    ]);
    const hits = new Set(
      (await prisma.media.findMany({ where: { AND: [where, { id: { in: rows.map((m) => m.id) } }] }, select: { id: true } })).map((m) => m.id),
    );
    return {
      total,
      offset,
      items: rows.map((m) => ({
        id: m.id,
        originalFilename: m.originalFilename,
        type: m.type,
        takenAt: m.takenAt,
        durationSec: m.durationSec,
        rating: m.rating,
        note: m.note,
        hasThumb: m.thumbnail !== null,
        hasProxy: m.proxyPath !== null,
        proxyHeight: m.proxyHeight,
        proxySizeBytes: m.proxySizeBytes === null ? null : Number(m.proxySizeBytes),
        height: m.height,
        sizeBytes: Number(m.sizeBytes),
        status: m.status,
        matched: hits.has(m.id),
      })),
    };
  });
}
