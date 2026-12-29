// Event record sheet (P12):
//   GET /api/projects/:id/export/events/summary?<filters>   what the sheet will hold, for the confirmation line
//   GET /api/projects/:id/export/events.csv?<filters>       the sheet itself (UTF-8 with BOM)
//
// Same filters and the same "an event is in when one of its files matches" rule as the event cards, but every
// matching event is written, not one page. Anyone who can view the project may export it (like Camtrap DP).
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { authorize } from "./auth/authz.ts";
import { BOM, eventRow, headerLine, rowLine } from "./event-sheet.ts";
import { filterSchema, mediaScope } from "./search-filter.ts";

const CHUNK = 500;

export function registerEventSheetRoutes(app: FastifyInstance, prisma: PrismaClient) {
  async function scope(req: { params: { id: string }; query: unknown }, reply: Parameters<typeof authorize>[2]) {
    const parsed = filterSchema.safeParse(req.query);
    if (!parsed.success) {
      void reply.code(400).send({ error: "invalid_query", message: parsed.error.issues[0]?.message ?? "篩選條件不正確" });
      return null;
    }
    const f = parsed.data;
    if (f.from && f.to && f.from > f.to) {
      void reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });
      return null;
    }
    const s = await mediaScope(prisma, req.params.id, f);
    return { ...s, eventWhere: { deploymentId: { in: s.deploymentIds }, media: { some: s.where } } };
  }

  app.get<{ Params: { id: string } }>("/api/projects/:id/export/events/summary", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "VIEWER");
    if (!who) return reply;
    const s = await scope(req, reply);
    if (!s) return reply;
    const project = await prisma.project.findUniqueOrThrow({ where: { id: req.params.id }, select: { name: true } });
    const [events, untagged, files] = await Promise.all([
      prisma.event.count({ where: s.eventWhere }),
      prisma.event.count({
        where: { ...s.eventWhere, observations: { none: { observationType: { not: "unclassified" } } } },
      }),
      prisma.media.count({ where: { deletedAt: null, event: s.eventWhere } }),
    ]);
    return { project: project.name, events, untagged, tagged: events - untagged, files };
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/export/events.csv", async (req, reply) => {
    const who = await authorize(prisma, req, reply, req.params.id, "VIEWER");
    if (!who) return reply;
    const s = await scope(req, reply);
    if (!s) return reply;
    const project = await prisma.project.findUniqueOrThrow({ where: { id: req.params.id }, select: { id: true, name: true } });

    // The list of events is fixed first (ids only, in a stable order: camera, time, id). The detail is then read for
    // those ids in chunks, so an edit made while the file is written can neither repeat an event nor push another one
    // over a page edge. An event that disappeared in between (regrouped, deleted) is counted and reported, not hidden.
    const order = await prisma.event.findMany({
      where: s.eventWhere,
      orderBy: [{ deploymentId: "asc" }, { startAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    let text = BOM + headerLine();
    let count = 0;
    let vanished = 0;
    for (let at = 0; at < order.length; at += CHUNK) {
      const ids = order.slice(at, at + CHUNK).map((o) => o.id);
      const found = await prisma.event.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          deploymentId: true,
          batchId: true,
          startAt: true,
          endAt: true,
          batch: { select: { name: true } },
          observations: {
            orderBy: { createdAt: "asc" },
            select: { observationType: true, count: true, comments: true, species: { select: { commonName: true } } },
          },
          media: {
            where: { deletedAt: null },
            orderBy: [{ takenAt: "asc" }, { id: "asc" }],
            select: { originalFilename: true, type: true, note: true },
          },
        },
      });
      const byId = new Map(found.map((e) => [e.id, e]));
      for (const id of ids) {
        const e = byId.get(id);
        if (!e) {
          vanished++;
          continue;
        }
        const d = s.info.get(e.deploymentId)!;
        text += rowLine(
          eventRow(project.name, {
            id: e.id,
            startAt: e.startAt,
            endAt: e.endAt,
            cameraName: s.cameraOf(e.deploymentId, e.batchId).name,
            locationName: d.locationName,
            timezone: d.timezone,
            batchName: e.batch?.name ?? null,
            observations: e.observations.map((o) => ({
              type: o.observationType,
              speciesName: o.species?.commonName ?? null,
              count: o.count,
              comments: o.comments,
            })),
            media: e.media,
          }),
        );
        count++;
      }
    }

    await prisma.auditLog.create({
      data: { userId: who.userId, action: "export.event_sheet", entity: "Project", entityId: project.id, detail: { events: count, vanished } },
    });
    const safe = project.name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "export";
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("X-Export-Events", String(count))
      .header("X-Export-Vanished", String(vanished))
      .header("Content-Disposition", `attachment; filename="event-sheet.csv"; filename*=UTF-8''${encodeURIComponent(`${safe}-事件紀錄表.csv`)}`)
      .send(text);
  });
}
