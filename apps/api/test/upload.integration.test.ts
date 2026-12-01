import { LocalStorage } from "@ctm/core";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { safeName } from "../src/routes-upload.ts";
import { connect, login, makeWorld, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const samples = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp");
const A = join(samples, "bushnell-07090001.MOV");
const B = join(samples, "bushnell-07220012.MOV");
const WRONG_CLOCK = join(samples, "bushnell-01220006.MOV");
const { prisma, up } = await connect();
const run = up && [A, B, WRONG_CLOCK].every(existsSync);

describe("safeName", () => {
  it("reduces to a plain base name", () => {
    expect(safeName("../../etc/evil.mp4")).toBe("evil.mp4");
    expect(safeName("C:\\DCIM\\100BUSHNELL\\IMG_1.MP4")).toBe("IMG_1.MP4");
    expect(safeName("山羌 01.MOV")).toBe("山羌 01.MOV");
    expect(safeName("..")).toBeNull();
    expect(safeName(".hidden.mp4")).toBeNull();
    expect(safeName("   ")).toBeNull();
    expect(safeName("a".repeat(250) + ".mp4")).toBeNull();
  });
});

describe.skipIf(!run)("web upload import", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;
  const bytes: Record<string, Buffer> = {};

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-upload-test-"));
    for (const p of [A, B, WRONG_CLOCK]) bytes[p] = await readFile(p);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    await rm(root, { recursive: true, force: true });
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  const startBatch = async (cookie = c.admin, deploymentId = w.depA.id) => {
    const res = await app.inject({ method: "POST", url: `/api/deployments/${deploymentId}/import-batches`, headers: { cookie } });
    return { res, id: res.json().batchId as string };
  };
  const upload = (
    batchId: string,
    name: string,
    body: Buffer,
    over: { cookie?: string; lastModified?: number } = {},
  ) =>
    app.inject({
      method: "PUT",
      url: `/api/import-batches/${batchId}/files?name=${encodeURIComponent(name)}${over.lastModified ? `&lastModified=${over.lastModified}` : ""}`,
      headers: { cookie: over.cookie ?? c.admin, "content-type": "application/octet-stream" },
      payload: body,
    });
  const finish = (batchId: string, cookie = c.admin) =>
    app.inject({ method: "POST", url: `/api/import-batches/${batchId}/finish`, headers: { cookie } });

  it("starts a batch with the collection day it is given, and refuses a bad one", async () => {
    const post = (payload: object) =>
      app.inject({ method: "POST", url: `/api/deployments/${w.depA.id}/import-batches`, headers: { cookie: c.admin }, payload });
    expect((await post({ retrievedOn: "nope" })).statusCode).toBe(400);
    const ok = await post({ retrievedOn: "2026-09-01" });
    expect(ok.statusCode).toBe(201);
    const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: ok.json().batchId } });
    expect(row.retrievedOn?.toISOString().slice(0, 10)).toBe("2026-09-01");
  });

  it("uploads files into one batch, dedupes, and closes it", async () => {
    const { id } = await startBatch();
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id } })).status).toBe("UPLOADING");

    const r1 = await upload(id, "bushnell-07090001.MOV", bytes[A]!);
    expect(r1.statusCode).toBe(200);
    expect(r1.json().status).toBe("imported");
    expect((await upload(id, "bushnell-07220012.MOV", bytes[B]!)).json().status).toBe("imported");
    // the same bytes again (even under another name) are a duplicate and store nothing
    expect((await upload(id, "copy.MOV", bytes[A]!)).json().status).toBe("duplicate");

    const fin = await finish(id);
    expect(fin.statusCode).toBe(200);
    expect(fin.json().imported).toBe(2);

    const media = await prisma.media.findMany({ where: { batchId: id }, include: { jobs: true } });
    expect(media.map((m) => m.originalFilename).sort()).toEqual(["bushnell-07090001.MOV", "bushnell-07220012.MOV"]);
    expect(media.every((m) => m.jobs.length === 3 && m.pcloudPath)).toBe(true);
    expect(await prisma.event.count({ where: { deploymentId: w.depA.id } })).toBeGreaterThan(0);
    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id } });
    expect(batch.source).toBe("WEB");
    expect(batch.status).not.toBe("UPLOADING");
    expect(batch.fileCount).toBe(3);
    expect(await prisma.auditLog.count({ where: { action: { in: ["import.start", "import.finish"] } } })).toBe(2);
  });

  it("keeps the original file name (not the temp path) and the supplied modified time", async () => {
    const { id } = await startBatch();
    const t = Date.UTC(2026, 6, 9, 3, 0, 0);
    await upload(id, "bushnell-07090001.MOV", bytes[A]!, { lastModified: t });
    const m = await prisma.media.findFirstOrThrow({ where: { batchId: id } });
    expect(m.originalFilename).toBe("bushnell-07090001.MOV");
    // 03:00Z is 11:00 on the wall clock of Asia/Taipei
    expect(m.fileMtime?.toISOString()).toBe("2026-07-09T11:00:00.000Z");
  });

  it("finishing re-checks the whole deployment: the wrong-clock file ends up suspect and the batch needs review", async () => {
    const { id } = await startBatch();
    await upload(id, "bushnell-07090001.MOV", bytes[A]!);
    await upload(id, "bushnell-07220012.MOV", bytes[B]!);
    await upload(id, "bushnell-01220006.MOV", bytes[WRONG_CLOCK]!);
    const fin = (await finish(id)).json();
    expect(fin.suspect).toBeGreaterThan(0);
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id } })).status).toBe("REVIEW");
    expect((await prisma.media.findFirstOrThrow({ where: { originalFilename: "bushnell-01220006.MOV" } })).timeStatus).toBe("SUSPECT");
  });

  it("neutralises path tricks in the file name", async () => {
    const { id } = await startBatch();
    const res = await upload(id, "../../evil.MOV", bytes[A]!);
    expect(res.json().status).toBe("imported");
    expect((await prisma.media.findFirstOrThrow({ where: { batchId: id } })).originalFilename).toBe("evil.MOV");
  });

  it("reports a file ffprobe cannot read as failed, and stores nothing", async () => {
    const { id } = await startBatch();
    const res = await upload(id, "broken.MP4", Buffer.from("this is not a video"));
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("failed");
    expect(res.json().error).not.toMatch(/ffprobe|ctm-upload|\\|\//); // no server paths or commands leak out
    expect(await prisma.media.count()).toBe(0);
    expect(existsSync(join(root, "originals"))).toBe(false);
  });

  it("rejects other file types, empty bodies and oversized files", async () => {
    const { id } = await startBatch();
    expect((await upload(id, "notes.txt", Buffer.from("hi"))).statusCode).toBe(415);
    expect((await upload(id, "a.MP4", Buffer.alloc(0))).statusCode).toBe(400);
    const small = await buildApp({ prisma, storage: new LocalStorage(root) }, { uploadMaxBytes: 1000 });
    const cookie = await login(small, "admin@example.com");
    const b = (await small.inject({ method: "POST", url: `/api/deployments/${w.depA.id}/import-batches`, headers: { cookie } })).json().batchId;
    const big = await small.inject({
      method: "PUT",
      url: `/api/import-batches/${b}/files?name=big.MOV`,
      headers: { cookie, "content-type": "application/octet-stream" },
      payload: Buffer.alloc(5000, 1),
    });
    expect(big.statusCode).toBe(413);
    expect(await prisma.media.count()).toBe(0);
  });

  it("refuses uploads to a finished batch", async () => {
    const { id } = await startBatch();
    await finish(id);
    const res = await upload(id, "bushnell-07090001.MOV", bytes[A]!);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("batch_closed");
  });

  it("leaves no temporary upload folders behind", async () => {
    const before = (await readdir(tmpdir())).filter((n) => n.startsWith("ctm-upload-") && !n.startsWith("ctm-upload-test-"));
    const { id } = await startBatch();
    await upload(id, "bushnell-07090001.MOV", bytes[A]!);
    await upload(id, "broken.MP4", Buffer.from("nope"));
    const after = (await readdir(tmpdir())).filter((n) => n.startsWith("ctm-upload-") && !n.startsWith("ctm-upload-test-"));
    expect(after.length).toBe(before.length);
  });

  describe("permissions", () => {
    it("needs login", async () => {
      const res = await app.inject({ method: "POST", url: `/api/deployments/${w.depA.id}/import-batches` });
      expect(res.statusCode).toBe(401);
    });

    it("only project administrators can start a batch: editors and viewers get 403, outsiders 404", async () => {
      expect((await startBatch(c.viewer)).res.statusCode).toBe(403);
      expect((await startBatch(c.editor)).res.statusCode).toBe(403);
      expect((await startBatch(c.outsider)).res.statusCode).toBe(404);
      expect((await startBatch(c.admin, w.depB.id)).res.statusCode).toBe(404); // another project's deployment
      expect(await prisma.importBatch.count()).toBe(0);
    });

    it("someone without access to the batch's project cannot upload to or finish it", async () => {
      const { id } = await startBatch();
      expect((await upload(id, "bushnell-07090001.MOV", bytes[A]!, { cookie: c.outsider })).statusCode).toBe(404);
      expect((await upload(id, "bushnell-07090001.MOV", bytes[A]!, { cookie: c.viewer })).statusCode).toBe(403);
      expect((await upload(id, "bushnell-07090001.MOV", bytes[A]!, { cookie: c.editor })).statusCode).toBe(403);
      expect((await finish(id, c.outsider)).statusCode).toBe(404);
      expect((await finish("018f0000-0000-7000-8000-000000000000")).statusCode).toBe(404);
      expect(await prisma.media.count()).toBe(0);
    });
  });
});
