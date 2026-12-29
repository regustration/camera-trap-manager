// Inbox: what the scanner found, and the person's decision of which deployment it belongs to.
// See docs/inbox-design.md.
//
//   GET  /api/projects/:id/inbox            -> batches waiting for or going through import
//   POST /api/import-batches/:id/assign     -> { deploymentId }
//
// Project administrators only (IMPORT_MIN_ROLE). Not registered at all when the server has no inbox
// (no INBOX_DIR, and always on a PUBLIC_MODE server): see app.ts and docs/split-architecture.md §7.2.
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { IMPORT_MIN_ROLE, authorize } from "./auth/authz.ts";
import { batchDefaults } from "@ctm/services";
import { asDate, resolvePlacement } from "./placement.ts";
import { linkVisitToBatch, toDay } from "./visit-link.ts";

// retrievedOn: the day the card was collected (YYYY-MM-DD); left out, the batch gets today's date when it is named.
// visitId: the inspection this card belongs to; it supplies the collection day when none is given.
const assignBody = z.object({ deploymentId: z.uuid(), retrievedOn: z.iso.date().optional(), visitId: z.uuid().optional(), confirmDateMismatch: z.boolean().optional(), startedOn: z.iso.date().optional(), cameraId: z.uuid().optional() });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Batches the inbox page shows: not finished (waiting, queued, running) or finished but needing a look. */
const SHOWN = ["PENDING_ASSIGN", "ASSIGNED", "PROCESSING", "REVIEW"] as const;

export function registerInboxRoutes(app: FastifyInstance, prisma: PrismaClient) {
  // The scanner discovers a restored card file in a new unassigned batch. Move only explicitly confirmed
  // missing paths back into the original manifest, so the worker processes the original batch on its next run.
  app.post<{ Params: { id: string } }>("/api/import-batches/:id/retry-inbox", async (req, reply) => {
    const batch = UUID.test(req.params.id) ? await prisma.importBatch.findUnique({ where: { id: req.params.id } }) : null;
    const who = await authorize(prisma, req, reply, batch?.source.endsWith("_INBOX") ? batch.projectId : null, IMPORT_MIN_ROLE);
    if (!who || !batch) return reply;
    const parsed = z.object({ visitId: z.uuid() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請指定原巡檢" });
    const restored = await prisma.$transaction(async (tx) => {
      // Same advisory lock as the scanner, so its READY rows cannot change midway through substitution.
      const lock = await tx.$queryRaw<Array<{ got: boolean }>>`SELECT pg_try_advisory_xact_lock(7310001) AS got`;
      if (!lock[0]?.got) return -1;
      await tx.$queryRaw`SELECT id FROM "ImportBatch" WHERE id = ${batch.id}::uuid FOR UPDATE`;
      const current = await tx.importBatch.findUniqueOrThrow({ where: { id: batch.id }, include: { visit: true } });
      if (!current.visit || current.visit.id !== parsed.data.visitId || current.visit.result !== "COLLECTED" ||
          current.curation === "ARCHIVED" || !["DONE", "REVIEW"].includes(current.status)) return -1;
      const pendingBatches = await tx.importBatch.findMany({ where: { projectId: current.projectId, source: current.source, inboxFolder: current.inboxFolder, status: "PENDING_ASSIGN" }, select: { id: true } });
      const pendingIds = pendingBatches.map((b) => b.id);
      for (const id of pendingIds) await tx.$queryRaw`SELECT id FROM "ImportBatch" WHERE id = ${id}::uuid FOR UPDATE`;
      const available = await tx.inboxFile.findMany({
        where: { batchId: { in: pendingIds }, batch: { status: "PENDING_ASSIGN" }, state: "READY" },
      });
      const missing = await tx.inboxFile.findMany({ where: { batchId: current.id, state: { in: ["FAILED", "IGNORED"] } } });
      let n = 0;
      for (const slot of missing) {
        const matches = available.filter((f) => f.source === slot.source && f.relPath === slot.relPath);
        if (matches.length !== 1 || missing.filter((f) => f.relPath === slot.relPath).length !== 1) continue;
        const file = matches[0]!;
        await tx.inboxFile.update({ where: { id: slot.id }, data: {
          ref: file.ref, sizeBytes: file.sizeBytes, mtime: file.mtime, state: "READY", lastChangedAt: file.lastChangedAt, mediaId: null, error: null,
        } });
        await tx.inboxFile.delete({ where: { id: file.id } });
        await tx.auditLog.create({ data: { userId: who.userId, action: "import.retry-inbox-file", entity: "ImportBatch", entityId: current.id, detail: { itemId: slot.id, sourceBatchId: file.batchId, path: slot.relPath, oldSize: String(slot.sizeBytes), newSize: String(file.sizeBytes) } } });
        n++;
      }
      if (!n) return 0;
      for (const id of pendingIds) {
        const count = await tx.inboxFile.count({ where: { batchId: id, state: { not: "IGNORED" } } });
        // Keep an empty scanned batch until the scanner's normal cleanup removes it.
        await tx.importBatch.updateMany({ where: { id, status: "PENDING_ASSIGN" }, data: { fileCount: count } });
      }
      await tx.importBatch.update({ where: { id: current.id }, data: { status: "ASSIGNED", heartbeatAt: null } });
      return n;
    });
    if (restored < 0) return reply.code(409).send({ error: "retry_changed", message: "原批次已變更或已歸檔，請重新整理" });
    if (!restored) return reply.code(409).send({ error: "no_ready_replacement", message: "尚未找到已複製完成的缺件。請把原檔放回相同的收件匣資料夾與路徑，等待掃描完成後再試。" });
    return { restored };
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/inbox", async (req, reply) => {
    const who = await authorize(prisma, req, reply, UUID.test(req.params.id) ? req.params.id : null, IMPORT_MIN_ROLE);
    if (!who) return reply;
    const projectId = req.params.id;

    const batches = await prisma.importBatch.findMany({
      where: { projectId, source: { in: ["LOCAL_INBOX", "PCLOUD_INBOX"] }, status: { in: [...SHOWN] } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        inboxFolder: true,
        fileCount: true,
        createdAt: true,
        deploymentId: true,
        camera: { select: { name: true } },
        deployment: { select: { locationName: true, camera: { select: { name: true } } } },
      },
    });
    const ids = batches.map((b) => b.id);
    const [byState, span, scan, sync] = await Promise.all([
      prisma.inboxFile.groupBy({ by: ["batchId", "state"], where: { batchId: { in: ids } }, _count: true, _sum: { sizeBytes: true } }),
      prisma.inboxFile.groupBy({
        by: ["batchId"],
        where: { batchId: { in: ids }, state: { not: "IGNORED" } },
        _min: { mtime: true },
        _max: { mtime: true },
      }),
      prisma.inboxScan.findFirst({ orderBy: { scannedAt: "desc" } }),
      prisma.cloudSync.findUnique({ where: { id: "storage" } }),
    ]);

    const spanOf = new Map(span.map((s) => [s.batchId, s]));

    // For the assign form: when each deployment's previous card was collected, so a new card that starts before that
    // (its dates overlap) can be flagged, and the days in between shown.
    const earlier = await prisma.importBatch.findMany({
      where: { deployment: { projectId }, retrievedOn: { not: null } },
      orderBy: [{ retrievedOn: "desc" }, { createdAt: "desc" }],
      select: { deploymentId: true, name: true, retrievedOn: true },
    });
    const previous: Record<string, { retrievedOn: string; name: string | null }> = {};
    for (const e of earlier) {
      if (e.deploymentId && !previous[e.deploymentId]) previous[e.deploymentId] = { retrievedOn: e.retrievedOn!.toISOString().slice(0, 10), name: e.name };
    }
    // What the assign form offers for start day and camera; only worked out while something waits to be assigned.
    const waiting = batches.some((b) => b.status === "PENDING_ASSIGN");
    const deployments = waiting ? await prisma.deployment.findMany({ where: { projectId }, select: { id: true } }) : [];
    const defaults = Object.fromEntries(await Promise.all(deployments.map(async (d) => [d.id, await batchDefaults(prisma, d.id)] as const)));
    return {
      defaults,
      previous,
      scan: scan ? { scannedAt: scan.scannedAt, warnings: scan.warnings as string[] } : null,
      // Estimated amount still waiting to upload to pCloud, and whether new files are on hold because of it.
      sync: sync ? { measuredAt: sync.measuredAt, pendingBytes: Number(sync.pendingBytes), thresholdBytes: Number(sync.thresholdBytes), paused: sync.paused } : null,
      batches: batches.map((b) => {
        const rows = byState.filter((r) => r.batchId === b.id && r.state !== "IGNORED");
        const n = (state: string) => rows.find((r) => r.state === state)?._count ?? 0;
        const total = rows.reduce((a, r) => a + r._count, 0);
        const bytes = rows.reduce((a, r) => a + Number(r._sum.sizeBytes ?? 0n), 0);
        const done = n("IMPORTED") + n("DUPLICATE") + n("FAILED");
        return {
          id: b.id,
          status: b.status,
          folder: b.inboxFolder, // null = files lying directly in the project folder
          createdAt: b.createdAt,
          fileCount: total,
          totalBytes: bytes,
          mtimeFrom: spanOf.get(b.id)?._min.mtime ?? null,
          mtimeTo: spanOf.get(b.id)?._max.mtime ?? null,
          copying: n("SEEN"), // "還有 N 個檔案複製中"
          progress: { done, total, imported: n("IMPORTED"), duplicate: n("DUPLICATE"), failed: n("FAILED") },
          deploymentId: b.deploymentId,
          camera: b.camera?.name ?? b.deployment?.camera.name ?? null,
          locationName: b.deployment?.locationName ?? null,
        };
      }),
    };
  });

  app.post<{ Params: { id: string } }>("/api/import-batches/:id/assign", async (req, reply) => {
    const batch = UUID.test(req.params.id)
      ? await prisma.importBatch.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true, status: true, source: true } })
      : null;
    // Only inbox batches have a projectId of their own; anything else looks like "not found" here.
    const who = await authorize(prisma, req, reply, batch?.source.endsWith("_INBOX") ? batch.projectId : null, IMPORT_MIN_ROLE);
    if (!who) return reply;

    const parsed = assignBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_body", message: "請選擇布設", issues: parsed.error.issues });

    // The client's id is never trusted: the deployment must be in the batch's own project. A deployment of another
    // project gets the same answer as one that does not exist, so ids of other projects cannot be probed.
    const dep = await prisma.deployment.findUnique({ where: { id: parsed.data.deploymentId }, select: { id: true, projectId: true, timezone: true } });
    if (!dep || dep.projectId !== batch!.projectId) {
      return reply.code(400).send({ error: "invalid_deployment", message: "這個布設不屬於此專案" });
    }

    let day = parsed.data.retrievedOn;
    if (parsed.data.visitId) {
      const visit = await prisma.fieldVisit.findUnique({ where: { id: parsed.data.visitId } });
      if (!visit || visit.projectId !== batch!.projectId || visit.deploymentId !== dep.id || visit.status !== "DONE" || visit.result !== "COLLECTED") {
        return reply.code(400).send({ error: "invalid_visit", message: "這筆巡檢不屬於所選的佈設，或結果不是「已回收」" });
      }
      const visitDay = toDay(visit.actualOn);
      if (day && visitDay && day !== visitDay && !parsed.data.confirmDateMismatch) {
        return reply.code(409).send({ error: "date_mismatch", message: `巡檢日期是 ${visitDay}，回收日填了 ${day}，請確認`, visitDay, batchDay: day });
      }
      day = day ?? visitDay ?? undefined;
    }

    const placement = await resolvePlacement(prisma, dep, { startedOn: parsed.data.startedOn, cameraId: parsed.data.cameraId, retrievedOn: day });
    if (!placement.ok) return reply.code(placement.code).send({ error: placement.error, message: placement.message });

    // Conditional update, not read-then-write: two clicks (or two people) cannot both win.
    const won = await prisma.$transaction(async (tx) => {
      const r = await tx.importBatch.updateMany({
        where: { id: batch!.id, status: "PENDING_ASSIGN" },
        data: {
          status: "ASSIGNED",
          deploymentId: dep.id,
          assignedById: who.userId,
          assignedAt: new Date(),
          cameraId: placement.cameraId,
          ...(placement.startedOn ? { startedOn: asDate(placement.startedOn) } : {}),
          ...(day ? { retrievedOn: asDate(day) } : {}),
        },
      });
      if (r.count !== 1) return false;
      if (parsed.data.visitId) {
        const l = await linkVisitToBatch(tx, parsed.data.visitId, batch!.id, { confirmDateMismatch: true, batchDay: day ?? null });
        if (!l.ok) throw Object.assign(new Error(l.message), { link: l });
      }
      await tx.auditLog.create({
        data: {
          userId: who.userId,
          action: "import.assign",
          entity: "ImportBatch",
          entityId: batch!.id,
          detail: { deploymentId: dep.id, retrievedOn: day, startedOn: placement.startedOn, cameraId: placement.cameraId, visitId: parsed.data.visitId },
        },
      });
      return true;
    }).catch((e: { link?: { code: number; error: string; message: string } }) => {
      if (e.link) return e.link;
      throw e;
    });
    if (typeof won === "object") return reply.code(won.code).send({ error: won.error, message: won.message });
    if (!won) return reply.code(409).send({ error: "already_assigned", message: "這個批次已經被指派過了，請重新整理" });
    return { ok: true, batchId: batch!.id, status: "ASSIGNED" };
  });
}
