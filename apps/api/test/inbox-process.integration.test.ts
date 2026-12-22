// Processor + crash recovery. Needs Postgres (ctm_test) and the sample videos in ../tmp; skipped otherwise.
import { LocalStorage, originalKey } from "@ctm/core";
import { LocalInbox, adopt, importFiles, processOnce, recoverCrashedBatches, restore, scanInbox } from "@ctm/services";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";
import { buildApp } from "../src/app.ts";

const { prisma, up } = await connect();
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const A = join(samples, "bushnell-07090001.MOV");
const B = join(samples, "browning-IMG_0022.MP4");
const run = up && existsSync(A) && existsSync(B);

describe.skipIf(!run)("inbox processor", () => {
  let base: string;
  let inboxDir: string;
  let storage: LocalStorage;
  let source: LocalInbox;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  const MTIME = new Date("2026-07-09T01:48:55Z"); // 09:48:55 in Taipei
  const opts = { chunk: 20, claimTimeoutMin: 30 };
  const deps = () => ({ prisma, source, storage });

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "ctm-proc-"));
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(base, { recursive: true, force: true });
    inboxDir = join(base, "inbox");
    await mkdir(inboxDir, { recursive: true });
    storage = new LocalStorage(join(base, "storage"));
    source = new LocalInbox(inboxDir);
    w = await makeWorld(prisma);
  });

  async function drop(rel: string, from: string | Buffer = A, mtime = MTIME) {
    const p = join(inboxDir, ...rel.split("/"));
    await mkdir(dirname(p), { recursive: true });
    if (typeof from === "string") await copyFile(from, p);
    else await writeFile(p, from);
    await utimes(p, mtime, mtime);
    return p;
  }
  const scan = () => scanInbox({ prisma, source }, { settleSec: 0 });
  /** Scan twice so files go SEEN -> READY (settle time 0), then give the batch to the deployment. */
  async function detectAndAssign() {
    await scan();
    await scan();
    const batch = await prisma.importBatch.findFirstOrThrow({ where: { status: "PENDING_ASSIGN" } });
    await prisma.importBatch.update({ where: { id: batch.id }, data: { status: "ASSIGNED", deploymentId: w.depA.id, assignedById: w.editor.id, assignedAt: new Date() } });
    return batch.id;
  }
  async function inboxFiles(): Promise<string[]> {
    const out: string[] = [];
    for await (const e of source.scan()) out.push(e.relPath);
    return out.sort();
  }
  const exists = (p: string) => stat(p).then(() => true, () => false);

  it("retries an explicitly restored missing inbox path into the same original card", async () => {
    await drop("Project A/SD1/a.MOV", A);
    await drop("Project A/SD1/b.MP4", Buffer.from("broken file"));
    const batchId = await detectAndAssign();
    const app = await buildApp({ prisma, storage });
    const cookie = await login(app, "admin@example.com");
    const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
    try {
      await prisma.deployment.update({ where: { id: w.depA.id }, data: { retrievalMonths: 2 } });
      const trip = (await call("POST", `/api/projects/${w.projectA.id}/trips`, { plannedOn: "2026-07-10", deploymentIds: [w.depA.id] })).json();
      const visitId = trip.visits[0].id;
      expect((await call("PUT", `/api/visits/${visitId}`, { version: 0, actualOn: "2026-07-10", result: "COLLECTED" })).statusCode).toBe(200);
      expect((await call("POST", `/api/visits/${visitId}/import-link`, { batchId, confirmDateMismatch: true })).statusCode).toBe(200);
      expect(await processOnce(deps(), opts)).toBe("worked");
      const recovery = async () => (await call("GET", `/api/projects/${w.projectA.id}/recovery`)).json();
      expect((await recovery()).pending[0]).toMatchObject({ importState: "partial", importBatch: { id: batchId, expected: 2, missing: 1 } });
      const slot = await prisma.inboxFile.findFirstOrThrow({ where: { batchId, state: "FAILED" } });
      await drop("Project A/SD1/b.MP4", B);
      await drop("Project A/SD1/another-card.MOV", A);
      await scan();
      await scan();
      const retry = await call("POST", `/api/import-batches/${batchId}/retry-inbox`, { visitId });
      expect(retry.statusCode).toBe(200);
      expect(retry.json()).toEqual({ restored: 1 });
      expect(await processOnce(deps(), opts)).toBe("worked");
      expect(await prisma.inboxFile.findUnique({ where: { id: slot.id } })).toMatchObject({ state: "IMPORTED", batchId });
      expect(await prisma.media.count({ where: { batchId } })).toBe(2);
      expect((await recovery()).pending).toEqual([]);
      expect(await prisma.inboxFile.count({ where: { relPath: { endsWith: "another-card.MOV" }, batchId: { not: batchId } } })).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("imports assigned files: moved into storage by id, Media + 3 jobs each, time kept, batch finished", async () => {
    await drop("Project A/SD1/DCIM/a.MOV", A);
    await drop("Project A/SD1/b.MP4", B);
    const batchId = await detectAndAssign();

    expect(await processOnce(deps(), opts)).toBe("worked");

    const media = await prisma.media.findMany({ where: { batchId }, include: { jobs: true } });
    expect(media).toHaveLength(2);
    expect(media.every((m) => m.deploymentId === w.depA.id && m.jobs.length === 3)).toBe(true);
    for (const m of media) {
      const ext = m.originalFilename.slice(m.originalFilename.lastIndexOf("."));
      expect(m.pcloudPath).toBe(originalKey(m.id, ext));
      expect(await storage.exists(m.pcloudPath!)).toBe(true);
    }
    // the file's own modification time survived the move (09:48:55 Taipei wall clock)
    const a = media.find((m) => m.originalFilename === "a.MOV")!;
    expect(a.fileMtime?.toISOString()).toBe("2026-07-09T09:48:55.000Z");
    expect((await stat(storage.localPath(a.pcloudPath!))).mtime.getTime()).toBe(MTIME.getTime());

    expect(await inboxFiles()).toEqual([]); // the inbox is empty again
    const files = await prisma.inboxFile.findMany();
    expect(files.every((f) => f.state === "IMPORTED")).toBe(true);
    expect(new Set(files.map((f) => f.mediaId))).toEqual(new Set(media.map((m) => m.id)));
    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    expect(["REVIEW", "DONE"]).toContain(batch.status);
    expect(batch.fileCount).toBe(2);
    expect(await prisma.event.count({ where: { deploymentId: w.depA.id } })).toBeGreaterThan(0);
  });

  it("does nothing for a batch nobody has assigned", async () => {
    const p = await drop("Project A/SD1/a.MOV");
    await scan();
    await scan();
    expect(await processOnce(deps(), opts)).toBe("idle");
    expect(await exists(p)).toBe(true);
    expect(await prisma.media.count()).toBe(0);
  });

  it("a file already in the library goes to _quarantine/duplicate; the same file twice in a batch is imported once", async () => {
    await drop("Project A/SD1/a.MOV", A);
    await drop("Project A/SD1/a-copy.MOV", A);
    await drop("Project A/SD1/b.MP4", B);
    // B is already known from an earlier import
    const earlier = await importFiles({ prisma, storage }, { deploymentId: w.depA.id, uploadedById: w.editor.id, paths: [B] });
    expect(earlier.imported).toHaveLength(1);
    const batchId = await detectAndAssign();

    await processOnce(deps(), opts);
    const state = Object.fromEntries((await prisma.inboxFile.findMany()).map((f) => [f.relPath.split("/").pop()!, f.state]));
    expect(state["b.MP4"]).toBe("DUPLICATE");
    expect(Object.values(state).filter((s) => s === "IMPORTED")).toHaveLength(1);
    expect(Object.values(state).filter((s) => s === "DUPLICATE")).toHaveLength(2);
    expect(await prisma.media.count()).toBe(2); // earlier B + one A
    expect(await inboxFiles()).toEqual([]);
    // the duplicates were moved, not deleted
    const dup = join(inboxDir, "_quarantine", "duplicate", batchId);
    expect((await readdir(join(dup, "Project A", "SD1"))).sort()).toHaveLength(2);
  });

  it("a broken file is quarantined as failed with its reason and does not stop the others", async () => {
    await drop("Project A/SD1/a.MOV", A);
    await drop("Project A/SD1/broken.mp4", Buffer.from("this is not a video"));
    const batchId = await detectAndAssign();

    await processOnce(deps(), opts);
    const broken = await prisma.inboxFile.findFirstOrThrow({ where: { relPath: { endsWith: "broken.mp4" } } });
    expect(broken.state).toBe("FAILED");
    expect(broken.error).toBeTruthy();
    expect(broken.mediaId).toBeNull();
    expect(await exists(join(inboxDir, "_quarantine", "failed", batchId, "Project A", "SD1", "broken.mp4"))).toBe(true);
    expect(await prisma.media.count()).toBe(1);
    expect((await prisma.inboxFile.findFirstOrThrow({ where: { relPath: { endsWith: "a.MOV" } } })).state).toBe("IMPORTED");
    expect(["REVIEW", "DONE"]).toContain((await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status);
  });

  it("imports the READY files, hands the batch back while others are still being copied, and finishes it later", async () => {
    await drop("Project A/SD1/a.MOV", A);
    const batchId = await detectAndAssign();
    const growing = await drop("Project A/SD1/b.MP4", B); // arrives after assignment
    await scan(); // files arriving after assignment never join the assigned batch: they start a new pending one
    const pending = await prisma.importBatch.findFirstOrThrow({ where: { status: "PENDING_ASSIGN" } });
    expect(pending.id).not.toBe(batchId);
    expect(await exists(growing)).toBe(true);

    // simulate a file of the assigned batch that has not settled yet
    const seen = await prisma.inboxFile.create({
      data: { batchId, source: "LOCAL", ref: "Project A/SD1/late.MOV", relPath: "Project A/SD1/late.MOV", sizeBytes: 5n, mtime: MTIME, state: "SEEN" },
    });
    await processOnce(deps(), opts);
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status).toBe("ASSIGNED"); // back in the queue
    expect(await prisma.media.count({ where: { batchId } })).toBe(1);

    expect(await processOnce(deps(), opts)).toBe("idle"); // only a SEEN file left: nothing to do yet
    await prisma.inboxFile.update({ where: { id: seen.id }, data: { state: "IGNORED" } }); // it vanished
    expect(await processOnce(deps(), opts)).toBe("worked"); // nothing left to wait for: finish
    expect(["REVIEW", "DONE"]).toContain((await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status);
  });

  it("a failed Media insert puts the file back in the inbox (compensation via restore)", async () => {
    const p = await drop("Project A/SD1/a.MOV");
    const entry = { ref: "Project A/SD1/a.MOV", relPath: "Project A/SD1/a.MOV", sizeBytes: (await stat(p)).size, mtimeMs: MTIME.getTime() };
    const taken = (await importFiles({ prisma, storage }, { deploymentId: w.depA.id, uploadedById: w.editor.id, paths: [B] })).imported[0]!.mediaId;
    // Reusing an existing media id makes `media.create` fail after the file was already moved into storage.
    const res = await importFiles(
      { prisma, storage },
      {
        deploymentId: w.depA.id,
        uploadedById: w.editor.id,
        paths: [p],
        mediaIds: { [p]: taken },
        store: (_f, key) => adopt(source, storage, entry, key),
        unstore: (_f, key) => restore(source, storage, entry, key),
      },
    );
    expect(res.outcomes).toEqual([expect.objectContaining({ status: "FAILED" })]);
    expect(await exists(p)).toBe(true); // back where it was
    expect((await stat(p)).mtime.getTime()).toBe(MTIME.getTime());
    expect(await storage.exists(originalKey(taken, ".MOV"))).toBe(false);
  });

  describe("crash recovery (one test per row of the table in the design)", () => {
    /** A batch whose worker died: PROCESSING, old heartbeat, one RUNNING file with an allocated media id. */
    async function crashed(rel: string, over: { stale?: boolean } = {}) {
      const batch = await prisma.importBatch.create({
        data: {
          projectId: w.projectA.id, inboxFolder: "SD1", source: "LOCAL_INBOX", status: "PROCESSING", deploymentId: w.depA.id, fileCount: 1,
          heartbeatAt: new Date(Date.now() - (over.stale === false ? 60_000 : 31 * 60_000)),
        },
      });
      const mediaId = "0197aaaa-0000-7000-8000-000000000001";
      const file = await prisma.inboxFile.create({
        data: { batchId: batch.id, source: "LOCAL", ref: rel, relPath: rel, sizeBytes: 10n, mtime: MTIME, state: "RUNNING", mediaId },
      });
      const key = originalKey(mediaId, ".mov");
      return { batch, file, mediaId, key, inboxPath: join(inboxDir, ...rel.split("/")) };
    }
    const putStored = async (key: string) => {
      const p = storage.localPath(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, "stored");
      await utimes(p, MTIME, MTIME);
    };
    const reload = async (id: string) => prisma.inboxFile.findUniqueOrThrow({ where: { id } });

    it("source still there, nothing stored, no Media: back to READY", async () => {
      const c = await crashed("Project A/SD1/a.mov");
      await drop("Project A/SD1/a.mov", Buffer.from("0123456789"));
      expect(await recoverCrashedBatches(deps(), opts)).toBe(1);
      expect(await reload(c.file.id)).toMatchObject({ state: "READY", mediaId: null });
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: c.batch.id } })).status).toBe("ASSIGNED");
      expect(await exists(c.inboxPath)).toBe(true);
    });

    it("source there AND a stored copy (copy across disks died halfway): stored copy deleted, READY", async () => {
      const c = await crashed("Project A/SD1/a.mov");
      await drop("Project A/SD1/a.mov", Buffer.from("0123456789"));
      await putStored(c.key);
      await recoverCrashedBatches(deps(), opts);
      expect(await reload(c.file.id)).toMatchObject({ state: "READY", mediaId: null });
      expect(await storage.exists(c.key)).toBe(false);
      expect(await exists(c.inboxPath)).toBe(true);
    });

    it("moved to storage but no Media row: moved back to the inbox, READY", async () => {
      const c = await crashed("Project A/SD1/a.mov");
      await putStored(c.key);
      await recoverCrashedBatches(deps(), opts);
      expect(await reload(c.file.id)).toMatchObject({ state: "READY", mediaId: null });
      expect(await storage.exists(c.key)).toBe(false);
      expect(await exists(c.inboxPath)).toBe(true);
      expect((await stat(c.inboxPath)).mtime.getTime()).toBe(MTIME.getTime());
    });

    it("file is nowhere: FAILED as missing", async () => {
      const c = await crashed("Project A/SD1/a.mov");
      await recoverCrashedBatches(deps(), opts);
      expect(await reload(c.file.id)).toMatchObject({ state: "FAILED", error: "missing", mediaId: null });
    });

    it("Media row exists: IMPORTED, and a leftover source file is quarantined as a duplicate", async () => {
      const c = await crashed("Project A/SD1/a.mov");
      await drop("Project A/SD1/a.mov", Buffer.from("0123456789"));
      await prisma.media.create({
        data: {
          id: c.mediaId, deploymentId: w.depA.id, batchId: c.batch.id, type: "VIDEO", originalFilename: "a.mov", sha256: "ab".repeat(16),
          sizeBytes: 10n, cameraTimeRaw: MTIME, cameraTimeSource: "CONTAINER", containerTime: MTIME, takenAt: MTIME, pcloudPath: c.key,
        },
      });
      await recoverCrashedBatches(deps(), opts);
      expect(await reload(c.file.id)).toMatchObject({ state: "IMPORTED" });
      expect(await exists(c.inboxPath)).toBe(false);
      expect(await exists(join(inboxDir, "_quarantine", "duplicate", c.batch.id, "Project A", "SD1", "a.mov"))).toBe(true);
      expect(await prisma.media.count()).toBe(1); // nothing created twice
    });

    it("a batch whose worker is still heartbeating is left alone", async () => {
      const c = await crashed("Project A/SD1/a.mov", { stale: false });
      expect(await recoverCrashedBatches(deps(), opts)).toBe(0);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: c.batch.id } })).status).toBe("PROCESSING");
      expect((await reload(c.file.id)).state).toBe("RUNNING");
    });

    it("processOnce repairs a crashed batch first and then imports it normally", async () => {
      await drop("Project A/SD1/a.MOV", A);
      const batchId = await detectAndAssign();
      // the previous worker claimed the file, wrote the id, moved it into storage, then died
      const row = await prisma.inboxFile.findFirstOrThrow({ where: { batchId } });
      const mediaId = "0197aaaa-0000-7000-8000-000000000002";
      const key = originalKey(mediaId, ".MOV");
      await adopt(source, storage, { ref: row.ref, relPath: row.relPath, sizeBytes: Number(row.sizeBytes), mtimeMs: row.mtime.getTime() }, key);
      await prisma.inboxFile.update({ where: { id: row.id }, data: { state: "RUNNING", mediaId } });
      await prisma.importBatch.update({ where: { id: batchId }, data: { status: "PROCESSING", heartbeatAt: new Date(Date.now() - 60 * 60_000) } });

      expect(await processOnce(deps(), opts)).toBe("worked");
      const m = await prisma.media.findMany({ where: { batchId } });
      expect(m).toHaveLength(1);
      expect(m[0]!.id).not.toBe(mediaId); // restored, then imported again under a fresh id
      expect(await storage.exists(key)).toBe(false);
      expect(await inboxFiles()).toEqual([]);
      expect((await prisma.inboxFile.findUniqueOrThrow({ where: { id: row.id } })).state).toBe("IMPORTED");
    });
  });
});
