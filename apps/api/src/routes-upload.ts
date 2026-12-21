// Web upload import. The browser creates a batch, sends the files one request each (raw bytes, so a
// 150 MB video never sits in memory and progress is easy), then closes the batch.
// Needs a project administrator (IMPORT_MIN_ROLE) on the deployment's project. Not registered when UPLOAD_ENABLED=false.
//
//   POST /api/deployments/:id/import-batches                          -> { batchId }
//   PUT  /api/import-batches/:id/files?name=<file name>&lastModified=<ms>   (body = file bytes)
//   POST /api/import-batches/:id/finish                               -> { imported, suspect }
import { ALLOWED_FILE, type Storage, safeName } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { z } from "zod";
import { IMPORT_MIN_ROLE, authorize } from "./auth/authz.ts";
import { finishBatch, importFiles } from "@ctm/services";
import { batchSelect, completenessOf, importStateOf, linkVisitToBatch, toDay } from "./visit-link.ts";

export { ALLOWED_FILE, safeName };
const DEFAULT_MAX_BYTES = 2 * 1024 ** 3;

const fileQuery = z.object({
  name: z.string().min(1).max(300),
  lastModified: z.coerce.number().int().positive().optional(),
  size: z.coerce.number().int().nonnegative().optional(),
});

/** One picked file as the browser reports it. The key tells two files of the same name apart. */
const pickedFile = z.object({ name: z.string().min(1).max(300), size: z.number().int().nonnegative(), lastModified: z.number().int().nonnegative().optional() });
const itemKey = (name: string, size?: number | null, lastModified?: number | null) => `${name}|${size ?? ""}|${lastModified ?? ""}`;

export function registerUploadRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; storage: Storage },
  opts: { maxBytes?: number; tmpRoot?: string } = {},
) {
  const { prisma } = deps;
  const maxBytes = opts.maxBytes ?? (Number(process.env.UPLOAD_MAX_BYTES) || DEFAULT_MAX_BYTES);
  const tmpRoot = opts.tmpRoot ?? tmpdir();

  // Hand the raw request stream to the route instead of buffering it.
  app.addContentTypeParser("application/octet-stream", (_req, payload, done) => done(null, payload));

  const audit = (userId: string, action: string, entityId: string, detail?: object) =>
    prisma.auditLog.create({ data: { userId, action, entity: "ImportBatch", entityId, detail } });

  app.post<{ Params: { id: string } }>("/api/deployments/:id/import-batches", async (req, reply) => {
    const dep = await prisma.deployment.findUnique({ where: { id: req.params.id }, select: { id: true, projectId: true } });
    const who = await authorize(prisma, req, reply, dep?.projectId, IMPORT_MIN_ROLE);
    if (!who) return reply;
    // Optional collection day (YYYY-MM-DD); left out, the batch is dated when it is named.
    // visitId: the inspection this card belongs to. It supplies the collection day and the link is made together with
    // the batch; a repeat for the same visit continues its unfinished batch instead of starting another.
    const body = z
      .object({
        retrievedOn: z.iso.date().optional(),
        visitId: z.uuid().optional(),
        confirmDateMismatch: z.boolean().optional(),
        // the picked list, registered before anything is sent: what the card was meant to bring
        files: z.array(pickedFile).max(20_000).optional(),
        // "retry the missing files of this card": names the batch to continue. Without it a visit that already has a batch is refused.
        retryBatchId: z.uuid().optional(),
      })
      .safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid_body", message: "回收日期格式為 YYYY-MM-DD" });
    let day = body.data.retrievedOn;
    const items = (body.data.files ?? []).map((f) => {
      const name = safeName(f.name) ?? f.name;
      return { key: itemKey(name, f.size, f.lastModified), name, sizeBytes: BigInt(f.size), lastModified: f.lastModified === undefined ? null : BigInt(f.lastModified) };
    });
    if (body.data.retryBatchId && !body.data.visitId) return reply.code(400).send({ error: "invalid_body", message: "重試缺件需要指定是哪一筆巡檢" });
    if (body.data.visitId) {
      const visit = await prisma.fieldVisit.findUnique({ where: { id: body.data.visitId }, include: { importBatch: { select: batchSelect } } });
      if (!visit || visit.deploymentId !== dep!.id || visit.status !== "DONE" || visit.result !== "COLLECTED") {
        return reply.code(400).send({ error: "invalid_visit", message: "這筆巡檢不屬於這個佈設，或結果不是「已回收」" });
      }
      const prev = visit.importBatch;
      if (prev) {
        const state = importStateOf(visit, prev)!;
        // Same card, files that did not arrive: only an explicit retry of this very batch continues it.
        if (!body.data.retryBatchId) {
          return reply.code(409).send({
            error: "visit_has_batch",
            batchId: prev.id,
            state,
            message: state === "imported" ? "這張卡已經匯入完成。另一張卡請從回收管理選它自己的巡檢；要補檔請先解除連結" : "這筆巡檢已有尚未完成的批次，請用「重試缺件」補齊，不要另開新批次",
          });
        }
        if (body.data.retryBatchId !== prev.id) return reply.code(409).send({ error: "retry_mismatch", message: "要重試的批次不是這筆巡檢目前連結的批次" });
        if (prev.source !== "WEB") return reply.code(409).send({ error: "not_web_batch", message: "這個批次來自收件匣，無法用網頁補傳" });
        if (prev.curation === "ARCHIVED") return reply.code(409).send({ error: "batch_archived", message: "這張卡的批次已經歸檔，請先解除歸檔再補匯入" });
        if (state === "imported") return reply.code(409).send({ error: "already_complete", message: "這張卡的檔案已經全部匯入，不需要重試" });
        const batchDay = toDay(prev.retrievedOn);
        if (day && batchDay && day !== batchDay && !body.data.confirmDateMismatch) {
          return reply.code(409).send({ error: "date_mismatch", message: `這個批次的回收日是 ${batchDay}，你填的是 ${day}，請確認`, visitDay: batchDay, batchDay: day });
        }
        // The list only ever grows: a retry of a few files cannot shrink what the card was meant to bring.
        const reopened = await prisma.$transaction(async (tx) => {
          const r = await tx.importBatch.updateMany({ where: { id: prev.id, curation: { not: "ARCHIVED" } }, data: { status: "UPLOADING" } });
          if (r.count === 0) return false;
          if (items.length) await tx.uploadItem.createMany({ data: items.map((i) => ({ ...i, batchId: prev.id })), skipDuplicates: true });
          return true;
        });
        if (!reopened) return reply.code(409).send({ error: "batch_archived", message: "這張卡的批次已經歸檔，請先解除歸檔再補匯入" });
        await audit(who.userId, "import.resume", prev.id, { visitId: visit.id });
        return reply.code(200).send({ batchId: prev.id, resumed: true });
      }
      if (body.data.retryBatchId) return reply.code(409).send({ error: "retry_mismatch", message: "這筆巡檢目前沒有連結的批次，請改用一般匯入" });
      const visitDay = toDay(visit.actualOn);
      if (day && visitDay && day !== visitDay && !body.data.confirmDateMismatch) {
        return reply.code(409).send({ error: "date_mismatch", message: `巡檢日期是 ${visitDay}，回收日填了 ${day}，請確認`, visitDay, batchDay: day });
      }
      day = day ?? visitDay ?? undefined;
    }
    const retrievedOn = day ? new Date(`${day}T00:00:00Z`) : undefined;
    const created = await prisma.$transaction(async (tx) => {
      const b = await tx.importBatch.create({
        data: { deploymentId: dep!.id, uploadedById: who.userId, status: "UPLOADING", source: "WEB", retrievedOn },
      });
      if (items.length) await tx.uploadItem.createMany({ data: items.map((i) => ({ ...i, batchId: b.id })), skipDuplicates: true });
      if (body.data.visitId) {
        const r = await linkVisitToBatch(tx, body.data.visitId, b.id, { confirmDateMismatch: true, batchDay: day ?? null });
        if (!r.ok) throw Object.assign(new Error(r.message), { link: r });
      }
      return b;
    }).catch((e: { link?: { code: number; error: string; message: string } }) => e);
    if (!("id" in created)) {
      const l = (created as { link?: { code: number; error: string; message: string } }).link;
      if (!l) throw created;
      return reply.code(l.code).send({ error: l.error, message: l.message });
    }
    await audit(who.userId, "import.start", created.id, { deploymentId: dep!.id, retrievedOn: day, visitId: body.data.visitId });
    return reply.code(201).send({ batchId: created.id });
  });

  async function loadBatch(id: string) {
    const batch = await prisma.importBatch.findUnique({ where: { id }, include: { deployment: { select: { projectId: true } } } });
    // inbox batches carry their own projectId (no deployment before assignment); web-upload batches get it from the deployment
    return { batch, projectId: batch?.projectId ?? batch?.deployment?.projectId };
  }

  // bodyLimit: Fastify checks Content-Length against it before our parser runs (default is only 1 MB).
  app.put<{ Params: { id: string } }>("/api/import-batches/:id/files", { bodyLimit: maxBytes }, async (req, reply) => {
    const { batch, projectId } = await loadBatch(req.params.id);
    const who = await authorize(prisma, req, reply, projectId, IMPORT_MIN_ROLE);
    if (!who) return reply;
    if (batch!.status !== "UPLOADING") {
      return reply.code(409).send({ error: "batch_closed", message: "這個匯入批次已經結束，請重新開始匯入" });
    }
    const q = fileQuery.safeParse(req.query);
    const name = q.success ? safeName(q.data.name) : null;
    if (!q.success || !name) return reply.code(400).send({ error: "invalid_name", message: "檔名不正確" });
    // Record the attempt first: whatever happens next, the card knows this file was meant to come.
    const key = itemKey(name, q.data.size, q.data.lastModified);
    const item = await prisma.uploadItem.upsert({
      where: { batchId_key: { batchId: batch!.id, key } },
      create: { batchId: batch!.id, key, name, sizeBytes: q.data.size === undefined ? null : BigInt(q.data.size), lastModified: q.data.lastModified === undefined ? null : BigInt(q.data.lastModified), attempts: 1 },
      update: { attempts: { increment: 1 } },
    });
    // A file that is already stored never turns back into a failure when a resend breaks off.
    const refuse = async (code: number, error: string, message: string) => {
      await prisma.uploadItem.updateMany({ where: { id: item.id, state: { notIn: ["IMPORTED", "DUPLICATE"] } }, data: { state: "FAILED", error: message } });
      return reply.code(code).send({ error, message });
    };
    if (!ALLOWED_FILE.test(name)) return refuse(415, "unsupported_type", "只支援 MP4、MOV、AVI、JPG 檔案");
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > maxBytes) return refuse(413, "too_large", "檔案太大");
    if (!(req.body && typeof (req.body as NodeJS.ReadableStream).pipe === "function")) {
      return refuse(415, "invalid_body", "請以 application/octet-stream 傳送檔案內容");
    }

    const dir = join(tmpRoot, `ctm-upload-${randomUUID()}`);
    const path = join(dir, name);
    try {
      await mkdir(dir, { recursive: true });
      let received = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          received += chunk.length;
          cb(received > maxBytes ? new Error("too_large") : null, chunk);
        },
      });
      try {
        await pipeline(req.body as NodeJS.ReadableStream, limit, createWriteStream(path));
      } catch (e) {
        const tooLarge = (e as Error).message === "too_large";
        return refuse(tooLarge ? 413 : 400, tooLarge ? "too_large" : "upload_interrupted", tooLarge ? "檔案太大" : "上傳中斷");
      }
      if (received === 0) return refuse(400, "empty_file", "檔案是空的");

      // Keep the card's own modified time: it is one of the clocks the time checks compare.
      if (q.data.lastModified) {
        const t = new Date(q.data.lastModified);
        await utimes(path, t, t);
      }
      const result = await importFiles(deps, {
        deploymentId: batch!.deploymentId!,
        uploadedById: who.userId,
        paths: [path],
        originalNames: { [path]: name },
        batchId: batch!.id,
        finalize: false,
        source: "WEB",
      });
      const done = result.imported[0];
      if (done) {
        await prisma.uploadItem.update({ where: { id: item.id }, data: { state: "IMPORTED", mediaId: done.mediaId, error: null } });
        return { status: "imported" as const, mediaId: done.mediaId, timeStatus: done.timeStatus, issues: done.issues };
      }
      if (result.duplicates.length) {
        // the server found the same file already stored: that accounts for it. An item that was imported earlier stays imported.
        await prisma.uploadItem.updateMany({ where: { id: item.id, state: { not: "IMPORTED" } }, data: { state: "DUPLICATE", error: null } });
        return { status: "duplicate" as const };
      }
      // The raw reason names server paths and commands: keep it in the log, give the person a plain message.
      req.log.warn({ file: name, reason: result.failed[0]?.error }, "upload import failed");
      const message = "無法讀取這個檔案（可能不是有效的影片，或檔案已損毀）";
      await prisma.uploadItem.updateMany({ where: { id: item.id, state: { notIn: ["IMPORTED", "DUPLICATE"] } }, data: { state: "FAILED", error: message } });
      return { status: "failed" as const, error: message };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  app.post<{ Params: { id: string } }>("/api/import-batches/:id/finish", async (req, reply) => {
    const { batch, projectId } = await loadBatch(req.params.id);
    const who = await authorize(prisma, req, reply, projectId, IMPORT_MIN_ROLE);
    if (!who) return reply;
    const summary = await finishBatch(prisma, batch!.id);
    // Closing the batch does not close the card: the answer says how many of the picked files are still missing.
    const brief = await prisma.importBatch.findUniqueOrThrow({ where: { id: batch!.id }, select: batchSelect });
    const c = completenessOf(brief);
    const result = { ...summary, expected: c.expected, missing: c.missing, failed: c.failed, complete: c.verifiable ? c.missing === 0 : null };
    await audit(who.userId, "import.finish", batch!.id, result);
    return result;
  });
}
