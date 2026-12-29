// Project-wide media search: filter by camera / deployment / batch, date range, species, tagging state, time status and
// file name, newest first, with paging. Needs VIEWER. The filters themselves live in search-filter.ts.
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authorize } from "./auth/authz.ts";
import { filterShape, mediaScope } from "./search-filter.ts";

const query = z.object({
  ...filterShape,
  order: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export function registerSearchRoutes(app: FastifyInstance, prisma: PrismaClient) {
  app.get<{ Params: { id: string } }>("/api/projects/:id/media", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const parsed = query.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "查詢條件不正確" });
    }
    const f = parsed.data;
    if (f.from && f.to && f.from > f.to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });

    const { where, info, cameraOf } = await mediaScope(prisma, req.params.id, f);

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
          batchId: true,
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
          cameraName: cameraOf(m.deploymentId, m.batchId).name,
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
