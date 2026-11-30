// Needs Postgres + migrated ctm_test (see apps/api/test/import.integration.test.ts) and tmp/ samples.
import { LocalStorage, overlayNameMatches, probeVideo, thumbKey } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeOcr } from "../src/ocr.ts";
import { MAX_ATTEMPTS, STALE_AFTER_MS, backoffMs, claimJob, recoverStaleJobs, runOnce } from "../src/runner.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://ctm:ctm@localhost:5432/ctm_test";
const sample = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../tmp/bushnell-07090001.MOV");
const prisma = createPrisma(TEST_URL);
let up = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  up = true;
} catch {
  up = false;
}

describe.skipIf(!(up && existsSync(sample)))("worker runner", () => {
  let root: string;
  let storage: LocalStorage;
  let deploymentId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-worker-test-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "Session","AuditLog","Job","Observation","MediaTag","AlbumMedia","Media","Event","TimeCorrection","ImportBatch","Deployment","Camera","Species","Tag","Album","ProjectMember","Project","User" CASCADE`,
    );
    await rm(root, { recursive: true, force: true });
    storage = new LocalStorage(root);
    const project = await prisma.project.create({ data: { name: "p" } });
    const camera = await prisma.camera.create({ data: { projectId: project.id, name: "c", brand: "BUSHNELL" } });
    deploymentId = (await prisma.deployment.create({ data: { projectId: project.id, cameraId: camera.id } })).id;
  });

  /** A media row that points at the real sample stored in the (temp) storage. */
  async function makeMedia(opts: { stored?: boolean; type?: "VIDEO" | "PHOTO"; jobs?: Array<"THUMBNAIL" | "PROXY" | "OCR_OVERLAY"> } = {}) {
    const probe = await probeVideo(sample);
    const m = await prisma.media.create({
      data: {
        deploymentId,
        type: opts.type ?? "VIDEO",
        originalFilename: "bushnell-07090001.MOV",
        sha256: randomBytes(16).toString("hex"),
        sizeBytes: BigInt(20_161_664),
        mimeType: "video/quicktime",
        durationSec: probe.durationSec,
        fps: probe.fps,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
        cameraTimeRaw: new Date("2026-07-09T17:48:39Z"),
        cameraTimeSource: "CONTAINER",
        takenAt: new Date("2026-07-09T09:48:39Z"),
        jobs: { create: (opts.jobs ?? ["THUMBNAIL", "PROXY"]).map((type) => ({ type })) },
      },
    });
    const key = `originals/${m.id.slice(0, 2)}/${m.id}.mov`;
    if (opts.stored !== false) await storage.put(sample, key);
    return prisma.media.update({ where: { id: m.id }, data: { pcloudPath: key } });
  }

  it("makes a thumbnail first, then a 720p proxy, and the media becomes READY", async () => {
    const m = await makeMedia();
    const logs: string[] = [];
    const deps = { prisma, storage, log: (l: string) => logs.push(l) };

    expect(await runOnce(deps)).toBe("done");
    expect(logs[0]).toMatch(/^THUMBNAIL/); // cheap job first
    let mid = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
    expect(mid.status).toBe("PROCESSING");
    expect(await prisma.mediaThumbnail.count({ where: { mediaId: m.id } })).toBe(1);
    expect(mid.proxyPath).toBeNull();

    expect(await runOnce(deps)).toBe("done");
    expect(await runOnce(deps)).toBe("idle");

    mid = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
    expect(mid.status).toBe("READY");
    expect(mid.proxyPath).toBe(`proxies/${m.id.slice(0, 2)}/${m.id}.mp4`);
    expect([mid.proxyWidth, mid.proxyHeight]).toEqual([1280, 720]);
    expect(Number(mid.proxySizeBytes)).toBeGreaterThan(0);
    expect(Number(mid.proxySizeBytes)).toBeLessThan(Number(mid.sizeBytes) / 3);

    // the thumbnail is a database row, not a file in storage
    expect(await storage.exists(thumbKey(m.id))).toBe(false);
    const row = await prisma.mediaThumbnail.findUniqueOrThrow({ where: { mediaId: m.id } });
    expect(row.contentType).toBe("image/jpeg");
    expect(row.bytes.length).toBeGreaterThan(1000);
    expect([row.width, row.height]).toEqual([640, 360]); // read from the JPEG header
    const thumbFile = join(root, "thumb-check.jpg");
    await writeFile(thumbFile, row.bytes);
    const thumb = await probeVideo(thumbFile);
    expect([thumb.width, thumb.height]).toEqual([640, 360]);
    const proxy = await probeVideo(storage.localPath(mid.proxyPath!));
    expect([proxy.videoCodec, proxy.audioCodec]).toEqual(["h264", "aac"]);
    expect(await prisma.job.count({ where: { status: "DONE" } })).toBe(2);
  });

  it("a photo has no proxy: that job completes without producing a file", async () => {
    const m = await makeMedia({ type: "PHOTO", jobs: ["PROXY"] });
    expect(await runOnce({ prisma, storage })).toBe("done");
    const after = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
    expect(after.proxyPath).toBeNull();
    expect(after.status).toBe("READY");
  });

  it("claims are exclusive: parallel claimers never get the same job", async () => {
    await makeMedia();
    await makeMedia();
    const claimed = await Promise.all(Array.from({ length: 6 }, () => claimJob(prisma)));
    const got = claimed.filter((c) => c !== null);
    expect(got).toHaveLength(4); // 2 media x 2 jobs
    expect(new Set(got.map((g) => g!.id)).size).toBe(4);
    expect(await claimJob(prisma)).toBeNull();
  });

  it("a failing job backs off and retries, then FAILs the media after the last attempt", async () => {
    const m = await makeMedia({ stored: false, jobs: ["THUMBNAIL"] });
    // original is "stored" in the DB row but missing on disk -> ffmpeg fails (retryable)
    await prisma.media.update({ where: { id: m.id }, data: { pcloudPath: `originals/${m.id.slice(0, 2)}/${m.id}.mov` } });
    const t0 = new Date(); // fake clock runs ahead of the job's creation time

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      const now = new Date(t0.getTime() + attempt * 3_600_000);
      expect(await runOnce({ prisma, storage, now: () => now })).toBe("retry");
      const j = await prisma.job.findFirstOrThrow();
      expect(j.status).toBe("QUEUED");
      expect(j.attempts).toBe(attempt);
      expect(j.error).toMatch(/ffmpeg/);
      expect(j.runAt.getTime()).toBe(now.getTime() + backoffMs(attempt));
      // not claimable until the backoff has passed
      expect(await runOnce({ prisma, storage, now: () => now })).toBe("idle");
    }
    const last = new Date(t0.getTime() + 99 * 3_600_000);
    expect(await runOnce({ prisma, storage, now: () => last })).toBe("failed");
    expect((await prisma.job.findFirstOrThrow()).status).toBe("FAILED");
    expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("FAILED");
  });

  it("a media without a stored original fails immediately (no pointless retries)", async () => {
    const m = await makeMedia({ jobs: ["THUMBNAIL"] });
    await prisma.media.update({ where: { id: m.id }, data: { pcloudPath: null } });
    expect(await runOnce({ prisma, storage })).toBe("failed");
    expect((await prisma.job.findFirstOrThrow()).attempts).toBe(1);
  });

  it("requeues jobs a crashed worker left RUNNING", async () => {
    const m = await makeMedia({ jobs: ["THUMBNAIL"] });
    const now = new Date("2026-11-25T12:00:00Z");
    await prisma.job.updateMany({
      where: { mediaId: m.id },
      data: { status: "RUNNING", attempts: 1, startedAt: new Date(now.getTime() - STALE_AFTER_MS - 1000) },
    });
    expect(await recoverStaleJobs(prisma, now)).toBe(1);
    const j = await prisma.job.findFirstOrThrow();
    expect(j.status).toBe("QUEUED");
    expect(j.error).toMatch(/worker stopped/);

    // a job that is merely running right now is left alone
    await prisma.job.update({ where: { id: j.id }, data: { status: "RUNNING", startedAt: now } });
    expect(await recoverStaleJobs(prisma, now)).toBe(0);
  });

  describe("burned-in overlay reading", () => {
    const stub = (over: object = {}) => async () => ({
      text: "M CORE_CAM 82F 27C 0 07-09-2026 17:48:42",
      layout: "BUSHNELL" as const,
      cameraName: "CORE_CAM",
      temperatureC: 27,
      pressureInHg: null,
      wallTime: new Date("2026-07-09T17:48:42Z"),
      ...over,
    });

    it("stores what the reader found and marks the media as read", async () => {
      const m = await makeMedia({ jobs: ["OCR_OVERLAY"] });
      expect(await runOnce({ prisma, storage, ocr: stub() })).toBe("done");
      const after = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
      expect(after).toMatchObject({ overlayCameraName: "CORE_CAM", temperatureC: 27, pressureInHg: null });
      expect(after.overlayTime?.toISOString()).toBe("2026-07-09T17:48:42.000Z");
      expect(after.overlayText).toContain("CORE_CAM");
      expect(after.overlayReadAt).not.toBeNull();
    });

    it("still marks it as read when nothing was readable, so it is not retried forever", async () => {
      const m = await makeMedia({ jobs: ["OCR_OVERLAY"] });
      await runOnce({ prisma, storage, ocr: stub({ text: "", cameraName: null, temperatureC: null, wallTime: null }) });
      const after = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.overlayReadAt).not.toBeNull();
      expect([after.overlayCameraName, after.overlayText, after.overlayTime]).toEqual([null, null, null]);
    });

    it("runs after thumbnails and proxies, and READY does not wait for it", async () => {
      const m = await makeMedia({ jobs: ["THUMBNAIL", "PROXY", "OCR_OVERLAY"] });
      const logs: string[] = [];
      const deps = { prisma, storage, ocr: stub(), log: (l: string) => logs.push(l) };
      await runOnce(deps);
      await runOnce(deps);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("READY"); // before OCR ran
      await runOnce(deps);
      expect(logs.map((l) => l.split(" ")[0])).toEqual(["THUMBNAIL", "PROXY", "OCR_OVERLAY"]);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("READY");
    });

    it("a failing reader never marks a playable video FAILED", async () => {
      const m = await makeMedia({ jobs: ["THUMBNAIL", "OCR_OVERLAY"] });
      const boom = async () => {
        throw new Error("wasm exploded");
      };
      let tick = Date.now() + 86_400_000; // a clock that jumps an hour per call, past every retry backoff
      const deps = { prisma, storage, ocr: boom, now: () => new Date((tick += 3_600_000)) };
      await runOnce(deps); // thumbnail
      for (let i = 0; i < MAX_ATTEMPTS; i++) await runOnce(deps);
      const job = await prisma.job.findFirstOrThrow({ where: { type: "OCR_OVERLAY" } });
      expect(job.status).toBe("FAILED");
      expect(job.error).toMatch(/wasm exploded/);
      expect((await prisma.media.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("READY");
    });

    it("reads the real sample with tesseract: camera name, temperature and time", async () => {
      const m = await makeMedia({ jobs: ["OCR_OVERLAY"] });
      expect(await runOnce({ prisma, storage })).toBe("done");
      const after = await prisma.media.findUniqueOrThrow({ where: { id: m.id } });
      expect(overlayNameMatches(after.overlayCameraName, "CORE_CAM")).toBe(true);
      expect(after.temperatureC).toBe(27);
      expect(after.overlayTime?.toISOString().slice(0, 16)).toBe("2026-07-09T17:48");
      await closeOcr();
    }, 60_000);
  });
});
