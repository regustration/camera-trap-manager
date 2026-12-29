import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("inbox API", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-inbox-api-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  /** An inbox batch as the scanner leaves it. */
  async function pendingBatch(over: { projectId?: string; folder?: string | null; files?: Array<{ state?: "SEEN" | "READY" | "IMPORTED" | "DUPLICATE" | "FAILED" | "IGNORED"; mtime?: string }> } = {}) {
    const files = over.files ?? [{ state: "READY" }, { state: "SEEN" }];
    const batch = await prisma.importBatch.create({
      data: {
        projectId: over.projectId ?? w.projectA.id,
        inboxFolder: over.folder === undefined ? "SD1" : over.folder,
        source: "LOCAL_INBOX",
        status: "PENDING_ASSIGN",
        fileCount: files.length,
      },
    });
    await prisma.inboxFile.createMany({
      data: files.map((f, i) => ({
        batchId: batch.id,
        source: "LOCAL",
        ref: `${batch.id}/${i}.mp4`,
        relPath: `Project A/SD1/${i}.mp4`,
        sizeBytes: 1000n,
        mtime: new Date(f.mtime ?? "2026-07-09T09:00:00Z"),
        state: f.state ?? "READY",
      })),
    });
    return batch;
  }

  const getInbox = (cookie: string | null = c.admin, projectId = w.projectA.id) =>
    app.inject({ url: `/api/projects/${projectId}/inbox`, headers: cookie ? { cookie } : {} });
  const assign = (batchId: string, body: unknown, cookie: string | null = c.admin) =>
    app.inject({ method: "POST", url: `/api/import-batches/${batchId}/assign`, headers: cookie ? { cookie } : {}, payload: body as object });

  describe("GET /api/projects/:id/inbox", () => {
    it("needs login, hides the project from non-members, and is for administrators only (editors and viewers get 403)", async () => {
      expect((await getInbox(null)).statusCode).toBe(401);
      expect((await getInbox(c.outsider)).statusCode).toBe(404);
      expect((await getInbox(c.viewer)).statusCode).toBe(403);
      expect((await getInbox(c.editor)).statusCode).toBe(403);
      expect((await getInbox(c.admin)).statusCode).toBe(200);
    });

    it("shows how much is estimated to wait for upload to the cloud, and whether new files are on hold", async () => {
      expect((await getInbox()).json().sync).toBeNull(); // the worker has not measured anything
      const measuredAt = new Date("2026-11-30T10:00:00Z");
      await prisma.cloudSync.create({ data: { id: "storage", measuredAt, pendingBytes: 70n * 1024n ** 3n, thresholdBytes: 64n * 1024n ** 3n, paused: true } });
      expect((await getInbox()).json().sync).toEqual({
        measuredAt: measuredAt.toISOString(),
        pendingBytes: 70 * 1024 ** 3,
        thresholdBytes: 64 * 1024 ** 3,
        paused: true,
      });
    });

    it("lists waiting batches with size, time range, copying count and progress, and the scanner warnings", async () => {
      await pendingBatch({
        files: [
          { state: "READY", mtime: "2026-07-09T09:00:00Z" },
          { state: "SEEN", mtime: "2026-07-10T09:00:00Z" },
          { state: "IMPORTED" },
          { state: "IGNORED" },
        ],
      });
      await prisma.inboxScan.create({ data: { source: "LOCAL", scannedAt: new Date(), durationMs: 5, fileCount: 3, warnings: ["資料夾「X」對不到任何專案"] } });
      const body = (await getInbox()).json();
      expect(body.scan.warnings).toEqual(["資料夾「X」對不到任何專案"]);
      expect(body.batches).toHaveLength(1);
      expect(body.batches[0]).toMatchObject({
        folder: "SD1",
        status: "PENDING_ASSIGN",
        fileCount: 3, // the ignored one does not count
        totalBytes: 3000,
        copying: 1,
        progress: { done: 1, total: 3, imported: 1 },
        deploymentId: null,
      });
      expect(body.batches[0].mtimeFrom).toBe("2026-07-09T09:00:00.000Z");
      expect(body.batches[0].mtimeTo).toBe("2026-07-10T09:00:00.000Z");
    });

    it("tells when each deployment's previous card was collected (the newest one), for the assign form", async () => {
      expect((await getInbox()).json().previous).toEqual({});
      const done = (deploymentId: string, name: string, day: string) =>
        prisma.importBatch.create({ data: { deploymentId, status: "DONE", source: "LOCAL_INBOX", name, retrievedOn: new Date(`${day}T00:00:00Z`) } });
      await done(w.depA.id, "old", "2026-07-01");
      await done(w.depA.id, "new", "2026-09-01");
      await done(w.depB.id, "other-project", "2026-08-01"); // another project: never shown here
      expect((await getInbox()).json().previous).toEqual({ [w.depA.id]: { retrievedOn: "2026-09-01", name: "new" } });
    });

    it("only shows batches of this project, and not web uploads or finished batches", async () => {
      await pendingBatch();
      await pendingBatch({ projectId: w.projectB.id });
      await prisma.importBatch.create({ data: { deploymentId: w.depA.id, projectId: w.projectA.id, uploadedById: w.editor.id, source: "WEB", status: "PENDING_ASSIGN" } });
      const done = await pendingBatch();
      await prisma.importBatch.update({ where: { id: done.id }, data: { status: "DONE" } });
      const review = await pendingBatch({ folder: "SD9" });
      await prisma.importBatch.update({ where: { id: review.id }, data: { status: "REVIEW", deploymentId: w.depA.id } });

      const batches = (await getInbox()).json().batches as Array<{ folder: string; status: string; camera: string | null }>;
      expect(batches.map((b) => [b.folder, b.status]).sort()).toEqual([["SD1", "PENDING_ASSIGN"], ["SD9", "REVIEW"]]);
      expect(batches.find((b) => b.status === "REVIEW")!.camera).toBe("cam-a");
    });
  });

  describe("POST /api/import-batches/:id/assign", () => {
    it("assigns, records who and when, and writes an audit entry", async () => {
      const b = await pendingBatch();
      const res = await assign(b.id, { deploymentId: w.depA.id });
      expect(res.statusCode).toBe(200);
      const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } });
      expect(row).toMatchObject({ status: "ASSIGNED", deploymentId: w.depA.id, assignedById: w.admin.id });
      expect(row.assignedAt).toBeInstanceOf(Date);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "import.assign" } });
      expect(log).toMatchObject({ userId: w.admin.id, entity: "ImportBatch", entityId: b.id });
      expect(log.detail).toEqual({ deploymentId: w.depA.id, startedOn: "2026-07-01", cameraId: w.depA.cameraId });
    });

    it("rejects editors and viewers (403), outsiders and strangers (404) without changing anything", async () => {
      const b = await pendingBatch();
      expect((await assign(b.id, { deploymentId: w.depA.id }, c.viewer)).statusCode).toBe(403);
      expect((await assign(b.id, { deploymentId: w.depA.id }, c.editor)).statusCode).toBe(403);
      expect((await assign(b.id, { deploymentId: w.depA.id }, c.outsider)).statusCode).toBe(404);
      expect((await assign(b.id, { deploymentId: w.depA.id }, null)).statusCode).toBe(401);
      expect((await assign("00000000-0000-4000-8000-000000000000", { deploymentId: w.depA.id })).statusCode).toBe(404);
      expect((await assign("not-a-uuid", { deploymentId: w.depA.id })).statusCode).toBe(404);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING_ASSIGN");
      expect(await prisma.auditLog.count({ where: { action: "import.assign" } })).toBe(0);
    });

    it("refuses a deployment of another project, and one that does not exist, with the same answer", async () => {
      const b = await pendingBatch();
      const other = await assign(b.id, { deploymentId: w.depB.id }, c.admin); // admin of A, not a member of B
      const missing = await assign(b.id, { deploymentId: "00000000-0000-4000-8000-000000000000" });
      expect(other.statusCode).toBe(400);
      expect(missing.statusCode).toBe(400);
      expect(other.json().error).toBe(missing.json().error);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING_ASSIGN");
    });

    it("keeps the collection day it is given, and rejects a bad one", async () => {
      const b = await pendingBatch();
      expect((await assign(b.id, { deploymentId: w.depA.id, retrievedOn: "2026-13-40" })).statusCode).toBe(400);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING_ASSIGN");
      expect((await assign(b.id, { deploymentId: w.depA.id, retrievedOn: "2026-09-01" })).statusCode).toBe(200);
      const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } });
      expect(row.retrievedOn?.toISOString().slice(0, 10)).toBe("2026-09-01");
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "import.assign" } });
      expect(log.detail).toEqual({ deploymentId: w.depA.id, retrievedOn: "2026-09-01", startedOn: "2026-07-01", cameraId: w.depA.cameraId });
    });

    it("leaves the collection day empty when none is given (it is filled in when the batch is named)", async () => {
      const b = await pendingBatch();
      await assign(b.id, { deploymentId: w.depA.id });
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).retrievedOn).toBeNull();
    });

    it("rejects a missing or malformed body", async () => {
      const b = await pendingBatch();
      expect((await assign(b.id, {})).statusCode).toBe(400);
      expect((await assign(b.id, { deploymentId: "nope" })).statusCode).toBe(400);
    });

    it("a second assignment gets 409 and does not change the first", async () => {
      const b = await pendingBatch();
      const depA2 = await prisma.deployment.create({
        data: { projectId: w.projectA.id, cameraId: w.depA.cameraId, timezone: "Asia/Taipei", deploymentStart: new Date("2026-10-02T00:00:00Z") },
      });
      expect((await assign(b.id, { deploymentId: w.depA.id })).statusCode).toBe(200);
      expect((await assign(b.id, { deploymentId: depA2.id })).statusCode).toBe(409);
      expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: b.id } })).deploymentId).toBe(w.depA.id);
    });

    it("two simultaneous clicks: exactly one wins", async () => {
      const b = await pendingBatch();
      const results = await Promise.all([assign(b.id, { deploymentId: w.depA.id }), assign(b.id, { deploymentId: w.depA.id }, c.admin)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(await prisma.auditLog.count({ where: { action: "import.assign" } })).toBe(1);
    });

    it("a web-upload batch cannot be assigned through this endpoint", async () => {
      const web = await prisma.importBatch.create({ data: { deploymentId: w.depA.id, uploadedById: w.editor.id, source: "WEB", status: "UPLOADING" } });
      expect((await assign(web.id, { deploymentId: w.depA.id })).statusCode).toBe(404);
    });
  });

  describe("existing features with batches that have no uploader or deployment yet", () => {
    it("the project dashboard lists an unassigned inbox batch instead of failing", async () => {
      await pendingBatch();
      const res = await app.inject({ url: `/api/projects/${w.projectA.id}/dashboard`, headers: { cookie: c.viewer } });
      expect(res.statusCode).toBe(200);
      const recent = res.json().recentBatches as Array<{ uploadedBy: string; camera: string | null }>;
      expect(recent).toHaveLength(1);
      expect(recent[0]).toMatchObject({ uploadedBy: "收件匣", camera: null });
    });

    it("after assignment the dashboard shows who assigned it", async () => {
      const b = await pendingBatch();
      await assign(b.id, { deploymentId: w.depA.id });
      const recent = (await app.inject({ url: `/api/projects/${w.projectA.id}/dashboard`, headers: { cookie: c.viewer } })).json().recentBatches;
      expect(recent[0]).toMatchObject({ uploadedBy: "admin", camera: "cam-a" });
    });

    it("a deployment with an inbox batch (and its files) can still be deleted", async () => {
      const b = await pendingBatch();
      await assign(b.id, { deploymentId: w.depA.id });
      const res = await app.inject({ method: "DELETE", url: `/api/deployments/${w.depA.id}`, headers: { cookie: c.editor } });
      expect(res.statusCode).toBe(200);
      expect(await prisma.importBatch.count()).toBe(0);
      expect(await prisma.inboxFile.count()).toBe(0);
    });

    it("deleting a project removes its unassigned inbox batches", async () => {
      await pendingBatch();
      await prisma.deployment.deleteMany({ where: { projectId: w.projectA.id } });
      const res = await app.inject({ method: "DELETE", url: `/api/projects/${w.projectA.id}`, headers: { cookie: c.admin } });
      expect(res.statusCode).toBe(200);
      expect(await prisma.importBatch.count()).toBe(0);
    });

    it("upload permission checks use the batch's own project (admin passes, editor and outsider do not)", async () => {
      const b = await pendingBatch();
      const put = (cookie: string) =>
        app.inject({ method: "PUT", url: `/api/import-batches/${b.id}/files?name=a.mp4`, headers: { cookie, "content-type": "application/octet-stream" }, payload: "x" });
      expect((await put(c.outsider)).statusCode).toBe(404);
      expect((await put(c.viewer)).statusCode).toBe(403);
      expect((await put(c.editor)).statusCode).toBe(403);
      expect((await put(c.admin)).statusCode).toBe(409); // authorized, but only UPLOADING batches take uploads
    });
  });
});
