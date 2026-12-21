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
import { batchSelect, batchView, importStateOf, linkVisitToBatch, toDay } from "./visit-link.ts";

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
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).max(100_000).default(0) }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "分頁參數不正確" });
    const where = { deploymentId: visit.deploymentId, OR: [{ visit: null }, { visit: { id: visit.id } }] };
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

  app.delete<{ Params: { id: string } }>("/api/visits/:id/import-link", async (req, reply) => {
    const visit = await prisma.fieldVisit.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true, importBatchId: true } });
    const who = await authorize(prisma, req, reply, visit?.projectId, IMPORT_MIN_ROLE);
    if (!who || !visit) return reply;
    await prisma.fieldVisit.update({ where: { id: visit.id }, data: { importBatchId: null } });
    await audit(who.userId, "visit.unlink-batch", visit.id, { batchId: visit.importBatchId });
    return reply.code(204).send();
  });
}

export function countStates(rows: { importState: string }[]) {
  const n = (s: string) => rows.filter((r) => r.importState === s).length;
  return { none: n("none"), running: n("running"), partial: n("partial"), failed: n("failed") };
}
