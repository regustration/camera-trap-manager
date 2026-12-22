// Disposable browser acceptance environment. Only the specifically named QA database may be cleared.
import { createPrisma } from "@ctm/db";
import { LocalStorage } from "@ctm/core";
import { mkdir, copyFile, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { buildApp } from "../src/app.ts";
import { makeWorld, plainMedia, testPassword, truncateAll } from "./helpers.ts";

const db = process.env.DATABASE_URL;
const dbTarget = db ? new URL(db) : null;
if (!dbTarget || !["localhost", "127.0.0.1", "[::1]"].includes(dbTarget.hostname) || dbTarget.pathname !== "/ctm_codex_r2_ui") {
  throw new Error("Use the local disposable ctm_codex_r2_ui database");
}
process.env.NODE_ENV = "test";
const prisma = createPrisma(db);
const root = await mkdtemp(join(tmpdir(), "ctm-codex-ui-"));
const storage = new LocalStorage(root);
const app = await buildApp({ prisma, storage, reports: { share: null } });
const dist = resolve("../../apps/web/dist");
const stop = resolve("test/codex-r2-ui.stop");
const faults = resolve("test/codex-r2-ui.faults.json");
// Test-only fault injection for one exact GET route. The file is optional, and
// never read by the production server. Delay is bounded so shutdown can finish.
app.addHook("onRequest", async (req, reply) => {
  if (req.method !== "GET" || !existsSync(faults)) return;
  const rule = JSON.parse(await readFile(faults, "utf8")) as { path: string; delayMs?: number; fail?: boolean };
  if (req.url.split("?")[0] !== rule.path) return;
  if (rule.delayMs) await new Promise((r) => setTimeout(r, Math.min(rule.delayMs!, 10_000)));
  if (rule.fail) return reply.code(503).send({ error: "qa_unavailable", message: "QA 模擬載入失敗" });
});
try {
  await truncateAll(prisma);
  const w = await makeWorld(prisma);
  await prisma.projectMember.create({ data: { projectId: w.projectB.id, userId: w.admin.id, role: "ADMIN" } });
  await prisma.user.update({ where: { id: w.outsider.id }, data: { isSuperuser: true } });
  const extra = [];
  for (let i = 2; i <= 4; i++) {
    const camera = await prisma.camera.create({ data: { name: "cam-" + i, brand: "BUSHNELL", projectId: w.projectA.id } });
    extra.push((await prisma.deployment.create({ data: { cameraId: camera.id, projectId: w.projectA.id, timezone: "Asia/Taipei" } })).id);
  }
  const ids = [w.depA.id, ...extra];
  await prisma.deployment.updateMany({ where: { id: { in: ids } }, data: { retrievalMonths: 2, nextRetrievalOn: new Date("2026-05-01"), deploymentStart: new Date("2026-05-01") } });
  for (let i = 0; i < 101; i++) {
    await prisma.fieldTrip.create({ data: { projectId: w.projectA.id, plannedOn: new Date(Date.UTC(2026, 4, i + 1)), visits: { create: { projectId: w.projectA.id, deploymentId: w.depA.id, dueOn: new Date("2026-05-01") } } } });
  }
  const batch = await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", name: "QA-101", retrievedOn: new Date("2026-08-15") } });
  const second = await prisma.importBatch.create({ data: { deploymentId: w.depA.id, status: "DONE", name: "QA-102", retrievedOn: new Date("2026-09-15") } });
  for (let i = 0; i < 101; i++) {
    const takenAt = new Date(Date.UTC(2026, 6, i + 1, 2));
    const event = await prisma.event.create({ data: { deploymentId: w.depA.id, batchId: batch.id, startAt: takenAt, endAt: takenAt } });
    const media = await prisma.media.create({ data: { ...plainMedia(w.depA.id), eventId: event.id, batchId: batch.id, originalFilename: "QA-" + i + ".MOV", takenAt, rating: i % 3 + 1, timeStatus: i % 2 ? "SUSPECT" : "OK" } });
    if (i === 100) {
      const sample = resolve("../../../tmp/bushnell-07090001.MOV");
      const key = "qa-play.MOV";
      const local = storage.localPath(key);
      await mkdir(dirname(local), { recursive: true });
      await copyFile(sample, local);
      const size = (await stat(sample)).size;
      await prisma.media.update({ where: { id: media.id }, data: { pcloudPath: key, sizeBytes: BigInt(size), status: "READY" } });
      await prisma.media.create({ data: { ...plainMedia(w.depA.id), eventId: event.id, batchId: batch.id, originalFilename: "QA-second.MOV", takenAt, pcloudPath: key, sizeBytes: BigInt(size), status: "READY" } });
    }
  }
  const other = await prisma.event.create({ data: { deploymentId: w.depA.id, batchId: second.id, startAt: new Date("2026-07-22"), endAt: new Date("2026-07-22") } });
  await prisma.media.create({ data: { ...plainMedia(w.depA.id), eventId: other.id, batchId: second.id, originalFilename: "SECOND.MOV" } });
  const types: Record<string, string> = { ".js": "application/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
  app.get("/*", async (req, reply) => {
    const path = resolve(dist, "." + req.url.split("?")[0]);
    const file = path.startsWith(dist + sep) && existsSync(path) && (await stat(path)).isFile() ? path : join(dist, "index.html");
    return reply.type(types[extname(file)] ?? "application/octet-stream").send(await readFile(file));
  });
  await app.listen({ host: "127.0.0.1", port: 3128 });
  console.log(JSON.stringify({ project: w.projectA.id, projectB: w.projectB.id, deployment: w.depA.id, batch: batch.id, event: other.id, eventBatch: second.id, storageRoot: root, password: testPassword }));
  const end = Date.now() + 12 * 60 * 1000;
  while (!existsSync(stop) && Date.now() < end) await new Promise((r) => setTimeout(r, 1000));
} finally {
  await app.close();
  await truncateAll(prisma);
  await prisma.$disconnect();
  await rm(root, { recursive: true, force: true });
}
