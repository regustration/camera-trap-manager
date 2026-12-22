// Collection management (P9): which collected cards still wait for an import, and the link between an
// inspection and its batch. Read = VIEWER, write = ADMIN (the same bar as importing).
//   GET    /api/projects/:id/recovery               -> inspections that need an import, and their counts
//   GET    /api/visits/:id/candidate-batches        -> batches of the visit's deployment that could be linked
//   POST   /api/visits/:id/import-link              -> { batchId, confirmDateMismatch? }
//   DELETE /api/visits/:id/import-link
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { IMPORT_MIN_ROLE, authorize } from "./auth/authz.ts";
import { batchSelect, batchView, importStateOf, linkVisitToBatch, loadCompleteness, toDay } from "./visit-link.ts";

export function registerRecoveryRoutes(app: FastifyInstance, prisma: PrismaClient) {
  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "FieldVisit", entityId, detail } });

  /** Collected inspections whose import is not finished, oldest first. */
  app.get<{ Params: { id: string } }>("/api/projects/:id/recovery", async (req, reply) => {
    if (!(await authorize(prisma, req, reply, req.params.id, "VIEWER"))) return reply;
    const visits = await prisma.fieldVisit.findMany({
      where: { projectId: req.params.id, status: "DONE", result: "COLLECTED" },
      orderBy: [{ actualOn: "asc" }, { createdAt: "asc" }],
      include: { importBatch: { select: batchSelect }, deployment: { include: { camera: { select: { name: true } } } } },
    });
    await loadCompleteness(prisma, visits.map((v) => v.importBatch));
    const rows = visits.map((v) => ({
      id: v.id,
      tripId: v.tripId,
      deploymentId: v.deploymentId,
      cameraName: v.deployment.camera.name,
      locationName: v.deployment.locationName,
      actualOn: toDay(v.actualOn),
      importState: importStateOf(v, v.importBatch)!,
      importBatch: batchView(v.importBatch),
    }));
    const pending = rows.filter((r) => r.importState !== "imported");
    return { pending, imported: rows.length - pending.length, counts: countStates(pending) };
  });

  app.get<{ Params: { id: string } }>("/api/visits/:id/candidate-batches", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id } });
    if (!(await authorize(prisma, req, reply, visit?.projectId, IMPORT_MIN_ROLE)) || !visit) return reply;
    // Paged (30 at a time, id as the last tie-break): the 31st candidate is as reachable as the first.
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).max(100_000).default(0), from: z.iso.date().optional(), to: z.iso.date().optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "分頁參數不正確" });
    const { from, to } = q.data;
    if (from && to && from > to) return reply.code(400).send({ error: "invalid_query", message: "起始日期不能晚於結束日期" });
    const where = { deploymentId: visit.deploymentId, OR: [{ visit: null }, { visit: { id: visit.id } }],
      ...(from || to ? { retrievedOn: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}) };
    const [total, batches] = await Promise.all([
      prisma.importBatch.count({ where }),
      prisma.importBatch.findMany({
        where,
        orderBy: [{ retrievedOn: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        skip: q.data.offset,
        take: q.data.limit,
        select: batchSelect,
      }),
    ]);
    reply.header("x-total-count", String(total));
    await loadCompleteness(prisma, batches);
    return batches.map(batchView);
  });

  app.post<{ Params: { id: string } }>("/api/visits/:id/import-link", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true } });
    const who = await authorize(prisma, req, reply, visit?.projectId, IMPORT_MIN_ROLE);
    if (!who || !visit) return reply;
    const parsed = z.object({ batchId: z.uuid(), confirmDateMismatch: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇要連結的批次" });
    const r = await linkVisitToBatch(prisma, visit.id, parsed.data.batchId, { confirmDateMismatch: parsed.data.confirmDateMismatch });
    if (!r.ok) return reply.code(r.code).send({ error: r.error, message: r.message, ...r.extra });
    await audit(who.userId, "visit.link-batch", visit.id, { batchId: parsed.data.batchId, confirmed: !!parsed.data.confirmDateMismatch });
    return { ok: true };
  });

  app.delete<{ Params: { id: string }; Querystring: { batchId?: string } }>("/api/visits/:id/import-link", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true, importBatchId: true, version: true } });
    const who = await authorize(prisma, req, reply, visit?.projectId, IMPORT_MIN_ROLE);
    if (!who || !visit) return reply;
    if (req.query.batchId && req.query.batchId !== visit.importBatchId) return reply.code(409).send({ error: "visit_changed", message: "巡檢已連結其他批次，請重新核對" });
    const removed = await prisma.fieldVisit.updateMany({ where: { id: visit.id, importBatchId: visit.importBatchId, version: visit.version }, data: { importBatchId: null } });
    if (!removed.count) return reply.code(409).send({ error: "visit_changed", message: "巡檢連結已變更，請重新整理" });
    await audit(who.userId, "visit.unlink-batch", visit.id, { batchId: visit.importBatchId });
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>("/api/visits/:id/verify-import", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, include: { importBatch: { select: batchSelect } } });
    const who = await authorize(prisma, req, reply, visit?.projectId, IMPORT_MIN_ROLE);
    if (!who || !visit) return reply;
    const parsed = z.object({ batchId: z.uuid() }).safeParse(req.body);
    await loadCompleteness(prisma, [visit.importBatch]);
    if (!parsed.success || parsed.data.batchId !== visit.importBatchId || importStateOf(visit, visit.importBatch) !== "unverified") {
      return reply.code(409).send({ error: "verify_changed", message: "此批次已變更或仍有可查核的缺件，請重新整理" });
    }
    const verified = await prisma.importBatch.updateMany({
      where: { id: parsed.data.batchId, visit: { id: visit.id, status: "DONE", result: "COLLECTED" }, uploadItems: { none: {} }, inboxFiles: { none: {} }, media: { some: { deletedAt: null } }, status: { in: ["DONE", "REVIEW"] } },
      data: { completenessConfirmedAt: new Date() },
    });
    if (!verified.count) return reply.code(409).send({ error: "verify_changed", message: "此批次已變更，請重新整理" });
    await audit(who.userId, "visit.verify-import", visit.id, { batchId: parsed.data.batchId });
    return { ok: true };
  });
}

export function countStates(rows: { importState: string }[]) {
  const n = (s: string) => rows.filter((r) => r.importState === s).length;
  return { none: n("none"), running: n("running"), partial: n("partial"), failed: n("failed"), unverified: n("unverified") };
}
