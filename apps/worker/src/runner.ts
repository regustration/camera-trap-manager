// Job runner: claims QUEUED jobs from Postgres and produces thumbnails / 720p proxies.
//  - claiming uses FOR UPDATE SKIP LOCKED, so any number of workers (or loops) can run safely
//  - failures retry with exponential backoff, then mark the job and media FAILED
//  - jobs left RUNNING by a crashed worker are requeued after STALE_AFTER_MS
import {
  type Storage,
  buildProxyArgs,
  buildThumbnailArgs,
  probeVideo,
  proxyKey,
  jpegSize,
  runFfmpeg,
} from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { type OverlayReader, readOverlay } from "./ocr.ts";

export const MAX_ATTEMPTS = 3;
export const STALE_AFTER_MS = 30 * 60_000;
const BACKOFF_BASE_MS = 30_000;

export interface WorkerDeps {
  prisma: PrismaClient;
  storage: Storage;
  ffmpegPath?: string;
  /** Reads the burned-in strip. Defaults to tesseract.js; tests pass a stub. */
  ocr?: OverlayReader;
  /** Per-ffmpeg timeout. */
  timeoutMs?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface ClaimedJob {
  id: string;
  mediaId: string;
  type: string;
  attempts: number;
}

/** Errors that will not get better by retrying. */
export class PermanentJobError extends Error {}

export async function claimJob(prisma: PrismaClient, now = new Date()): Promise<ClaimedJob | null> {
  // Thumbnails (cheap) before proxies (expensive) so the gallery fills in quickly.
  const rows = await prisma.$queryRaw<ClaimedJob[]>`
    UPDATE "Job" SET "status" = 'RUNNING', "startedAt" = ${now}, "attempts" = "attempts" + 1
    WHERE "id" = (
      SELECT "id" FROM "Job"
      WHERE "status" = 'QUEUED' AND "runAt" <= ${now}
      ORDER BY "type", "runAt", "createdAt"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "mediaId", "type", "attempts"`;
  return rows[0] ?? null;
}

export function backoffMs(attempts: number): number {
  return BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1);
}

export async function recoverStaleJobs(prisma: PrismaClient, now = new Date()): Promise<number> {
  const stale = await prisma.job.findMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
  });
  for (const j of stale) {
    await settleFailure(prisma, j.id, j.mediaId, j.type, j.attempts, "worker stopped while running this job", now);
  }
  return stale.length;
}

async function settleFailure(
  prisma: PrismaClient,
  jobId: string,
  mediaId: string,
  type: string,
  attempts: number,
  message: string,
  now: Date,
  permanent = false,
) {
  if (permanent || attempts >= MAX_ATTEMPTS) {
    await prisma.job.update({
      where: { id: jobId },
      data: { status: "FAILED", error: message.slice(0, 1000), finishedAt: now },
    });
    // Reading the overlay is a bonus: its failure must not mark a perfectly playable video as failed.
    if (type !== "OCR_OVERLAY") await prisma.media.update({ where: { id: mediaId }, data: { status: "FAILED" } });
  } else {
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: "QUEUED",
        error: message.slice(0, 1000),
        runAt: new Date(now.getTime() + backoffMs(attempts)),
      },
    });
  }
}

/**
 * READY once every thumbnail/proxy job for the media is DONE. A failed one leaves it FAILED (original is still
 * usable). The overlay reading is not waited for: the gallery should not sit "processing" behind OCR.
 */
async function refreshMediaStatus(prisma: PrismaClient, mediaId: string) {
  const jobs = await prisma.job.findMany({ where: { mediaId, type: { not: "OCR_OVERLAY" } }, select: { status: true } });
  if (jobs.length > 0 && jobs.every((j) => j.status === "DONE")) {
    await prisma.media.update({ where: { id: mediaId }, data: { status: "READY" } });
  }
}

/** Give ffmpeg a real path: in place for a local disk, a temp copy for remote storage. */
async function withLocalFile<T>(storage: Storage, key: string, ext: string, work: string, fn: (path: string) => Promise<T>) {
  if (storage.localPath) return fn(storage.localPath(key));
  const copy = join(work, `source${ext}`);
  await pipeline(storage.open(key), createWriteStream(copy));
  return fn(copy);
}

async function processJob(deps: WorkerDeps, job: ClaimedJob): Promise<void> {
  const { prisma, storage } = deps;
  const media = await prisma.media.findUnique({ where: { id: job.mediaId } });
  if (!media) throw new PermanentJobError("media no longer exists");
  if (!media.pcloudPath) throw new PermanentJobError("media has no stored original");
  if (media.status === "PENDING") await prisma.media.update({ where: { id: media.id }, data: { status: "PROCESSING" } });

  if (job.type === "PROXY" && media.type === "PHOTO") return; // photos browse as they are

  const work = await mkdtemp(join(tmpdir(), "ctm-worker-"));
  try {
    const ext = extname(media.pcloudPath) || ".mov";
    const ff = { ffmpegPath: deps.ffmpegPath, timeoutMs: deps.timeoutMs };

    if (job.type === "THUMBNAIL") {
      const out = join(work, "thumb.jpg");
      await withLocalFile(storage, media.pcloudPath, ext, work, (src) =>
        runFfmpeg(buildThumbnailArgs(src, out, media.durationSec), ff),
      );
      // The bytes go to the database, not to storage: a gallery page reads dozens at once (docs/split-architecture.md §7.0).
      const bytes = await readFile(out);
      const size = jpegSize(bytes);
      const dims = { width: size?.width ?? null, height: size?.height ?? null };
      await prisma.mediaThumbnail.upsert({
        where: { mediaId: media.id },
        create: { mediaId: media.id, bytes, ...dims },
        update: { bytes, ...dims, createdAt: deps.now?.() ?? new Date() },
      });
      return;
    }

    if (job.type === "PROXY") {
      const out = join(work, "proxy.mp4");
      await withLocalFile(storage, media.pcloudPath, ext, work, (src) =>
        runFfmpeg(buildProxyArgs(src, out, { fps: media.fps, hasAudio: !!media.audioCodec }), ff),
      );
      const made = await probeVideo(out);
      const key = proxyKey(media.id);
      await storage.put(out, key);
      await prisma.media.update({
        where: { id: media.id },
        data: {
          proxyPath: key,
          proxyWidth: made.width,
          proxyHeight: made.height,
          proxySizeBytes: BigInt((await stat(out)).size),
          proxyStoredAt: null, // a rebuilt file has to be sent to R2 again (syncProxies)
        },
      });
      return;
    }

    if (job.type === "OCR_OVERLAY") {
      const read = deps.ocr ?? readOverlay;
      const r = await withLocalFile(storage, media.pcloudPath, ext, work, (src) => read(src, media.durationSec, work));
      await prisma.media.update({
        where: { id: media.id },
        data: {
          overlayText: r.text || null,
          overlayCameraName: r.cameraName,
          temperatureC: r.temperatureC,
          pressureInHg: r.pressureInHg,
          overlayTime: r.wallTime,
          overlayReadAt: deps.now?.() ?? new Date(), // set even when nothing was readable: it was tried
        },
      });
      return;
    }

    throw new PermanentJobError(`unsupported job type ${job.type}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export type RunResult = "idle" | "done" | "failed" | "retry";

/** Claim and run one job. */
export async function runOnce(deps: WorkerDeps): Promise<RunResult> {
  const { prisma } = deps;
  const log = deps.log ?? (() => {});
  const now = () => deps.now?.() ?? new Date();

  const job = await claimJob(prisma, now());
  if (!job) return "idle";
  const started = Date.now();
  try {
    await processJob(deps, job);
    await prisma.job.update({ where: { id: job.id }, data: { status: "DONE", error: null, finishedAt: now() } });
    await refreshMediaStatus(prisma, job.mediaId);
    log(`${job.type} ${job.mediaId} done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return "done";
  } catch (e) {
    const permanent = e instanceof PermanentJobError;
    const message = (e as Error).message;
    await settleFailure(prisma, job.id, job.mediaId, job.type, job.attempts, message, now(), permanent);
    const final = permanent || job.attempts >= MAX_ATTEMPTS;
    log(`${job.type} ${job.mediaId} ${final ? "FAILED" : `will retry (attempt ${job.attempts})`}: ${message}`);
    return final ? "failed" : "retry";
  }
}

export async function runLoop(
  deps: WorkerDeps,
  opts: { signal: AbortSignal; pollMs?: number; concurrency?: number },
): Promise<void> {
  const pollMs = opts.pollMs ?? 2000;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        opts.signal.removeEventListener("abort", done);
        resolve();
      };
      const t = setTimeout(done, ms);
      opts.signal.addEventListener("abort", done, { once: true });
    });

  let lastRecover = 0;
  const lane = async () => {
    while (!opts.signal.aborted) {
      if (Date.now() - lastRecover > 5 * 60_000) {
        lastRecover = Date.now();
        try {
          const n = await recoverStaleJobs(deps.prisma);
          if (n) deps.log?.(`recovered ${n} stale job(s)`);
        } catch (e) {
          // Same as runOnce below: a database that is briefly unreachable must not end the worker.
          deps.log?.(`recover error: ${(e as Error).message}`);
        }
      }
      let result: RunResult = "idle";
      try {
        result = await runOnce(deps);
      } catch (e) {
        deps.log?.(`runner error: ${(e as Error).message}`); // e.g. database briefly unreachable
      }
      if (result === "idle") await sleep(pollMs);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 1 }, lane));
}
