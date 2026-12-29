import {
  type FileFacts,
  type Storage,
  newMediaId,
  originalKey,
  readFileFacts,
  resolveBatchTimes,
} from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { extname } from "node:path";
import { recomputeDeploymentTimes, toCoreCorrection } from "./time.ts";
import { batchDefaults, ensureBatchName } from "./batch.ts";
import { rebuildEvents } from "./events.ts";

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

export interface ImportInput {
  deploymentId: string;
  uploadedById?: string | null;
  paths: string[];
  source?: string;
  note?: string;
  /** Concurrency for hashing/probing; files are 20-150 MB so keep it low. */
  concurrency?: number;
  /** Add to a batch created earlier (web upload sends files one by one). Otherwise a new batch is made. */
  batchId?: string;
  /** false = leave batch status, time re-evaluation and event grouping to `finishBatch`. Default true. */
  finalize?: boolean;
  /** Real file names when the paths on disk are temporary (path -> original name). */
  originalNames?: Record<string, string>;
  /** Id to use for each file (path -> media id) instead of a fresh one. The inbox allocates ids up front so a crash can be recovered. */
  mediaIds?: Record<string, string>;
  /** Put a file into storage under `key`. Default: copy it (`storage.put`). The inbox passes a move instead. */
  store?: (file: { path: string; originalFilename: string }, key: string) => Promise<void>;
  /** Undo `store` when creating the Media row fails. Default: `storage.remove(key)`. */
  unstore?: (file: { path: string; originalFilename: string }, key: string) => Promise<void>;
  /** false = do not add the paths to the batch's fileCount (the inbox scanner keeps that number itself). Default true. */
  countFiles?: boolean;
}

/** What happened to one input path. Lets callers map results back to their own records. */
export type FileOutcome =
  | { path: string; status: "IMPORTED"; mediaId: string }
  | { path: string; status: "DUPLICATE" }
  | { path: string; status: "FAILED"; error: string };

export interface ImportResult {
  batchId: string;
  imported: Array<{ mediaId: string; filename: string; timeStatus: string; issues: string[] }>;
  duplicates: string[];
  failed: Array<{ filename: string; error: string }>;
  /** One entry per input path, in no particular order. */
  outcomes: FileOutcome[];
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export async function importFiles(
  deps: { prisma: PrismaClient; storage: Storage },
  input: ImportInput,
): Promise<ImportResult> {
  const { prisma, storage } = deps;
  const deployment = await prisma.deployment.findUniqueOrThrow({ where: { id: input.deploymentId } });
  const corrections = (await prisma.timeCorrection.findMany({ where: { deploymentId: deployment.id } })).map(
    toCoreCorrection,
  );

  const batch = input.batchId
    ? await prisma.importBatch.update({
        where: { id: input.batchId },
        data: input.countFiles === false ? {} : { fileCount: { increment: input.paths.length } },
      })
    : await prisma.importBatch.create({
        data: {
          deploymentId: deployment.id,
          // the camera in use since the previous card, which may differ from the one the deployment was made with
          cameraId: (await batchDefaults(prisma, deployment.id)).cameraId,
          uploadedById: input.uploadedById,
          status: "PROCESSING",
          source: input.source ?? "CLI",
          note: input.note,
          fileCount: input.paths.length,
        },
      });

  const result: ImportResult = { batchId: batch.id, imported: [], duplicates: [], failed: [], outcomes: [] };

  // 1) Read facts (hash + ffprobe). A bad file must not sink the batch.
  const factsOrError = await mapLimit(input.paths, input.concurrency ?? 2, async (p) => {
    try {
      return { ok: true as const, facts: await readFileFacts(p, { tz: deployment.timezone, originalFilename: input.originalNames?.[p] }) };
    } catch (e) {
      return { ok: false as const, path: p, error: (e as Error).message };
    }
  });
  const facts: FileFacts[] = [];
  for (const r of factsOrError) {
    if (r.ok) facts.push(r.facts);
    else {
      result.failed.push({ filename: r.path, error: r.error });
      result.outcomes.push({ path: r.path, status: "FAILED", error: r.error });
    }
  }

  // 2) Drop files we already have (sha256 is unique), and duplicates inside this batch.
  const existing = new Set(
    (await prisma.media.findMany({ where: { sha256: { in: facts.map((f) => f.sha256) } }, select: { sha256: true } })).map(
      (m) => m.sha256,
    ),
  );
  const seen = new Set<string>();
  const fresh: FileFacts[] = [];
  for (const f of facts) {
    if (existing.has(f.sha256) || seen.has(f.sha256)) {
      result.duplicates.push(f.originalFilename);
      result.outcomes.push({ path: f.path, status: "DUPLICATE" });
    } else {
      seen.add(f.sha256);
      fresh.push(f);
    }
  }

  // 3) Resolve times with batch context, then store + insert one by one (compensating on failure).
  const analyzed = resolveBatchTimes(
    fresh,
    { tz: deployment.timezone, start: deployment.deploymentStart, end: deployment.deploymentEnd },
    corrections,
  );

  for (const a of analyzed) {
    const mediaId = input.mediaIds?.[a.path] ?? newMediaId();
    const ext = extname(a.originalFilename);
    const key = originalKey(mediaId, ext);
    const isPhoto = [".jpg", ".jpeg"].includes(ext.toLowerCase());
    try {
      await (input.store ?? ((f, k) => storage.put(f.path, k)))(a, key);
      try {
        await prisma.media.create({
          data: {
            id: mediaId,
            deploymentId: deployment.id,
            batchId: batch.id,
            type: isPhoto ? "PHOTO" : "VIDEO",
            status: "PENDING",
            pcloudPath: key, // storage key (pCloud path once that backend is wired)
            originalFilename: a.originalFilename,
            sha256: a.sha256,
            sizeBytes: BigInt(a.sizeBytes),
            mimeType: MIME[ext.toLowerCase()] ?? null,
            width: a.probe.width,
            height: a.probe.height,
            fps: a.probe.fps,
            durationSec: a.probe.durationSec,
            videoCodec: a.probe.videoCodec,
            audioCodec: a.probe.audioCodec,
            probeJson: a.probe.raw as object,
            cameraTimeRaw: a.time.cameraTimeRaw,
            cameraTimeSource: a.time.cameraTimeSource,
            fileMtime: a.mtimeWall,
            containerTime: a.containerWall,
            takenAt: a.time.takenAt,
            appliedOffsetSec: a.time.appliedOffsetSec,
            timeStatus: a.time.timeStatus,
            timeNote: a.time.issues.length ? a.time.issues.map((x) => `${x.code}: ${x.message}`).join("; ") : null,
            sequenceNumber: a.filename.sequence,
            jobs: { create: [{ type: "THUMBNAIL" }, { type: "PROXY" }, { type: "OCR_OVERLAY" }] },
          },
        });
      } catch (e) {
        // do not leave orphaned objects behind
        await (input.unstore ?? ((_f, k) => storage.remove(k)))(a, key);
        throw e;
      }
      result.imported.push({
        mediaId,
        filename: a.originalFilename,
        timeStatus: a.time.timeStatus,
        issues: a.time.issues.map((i) => i.code),
      });
      result.outcomes.push({ path: a.path, status: "IMPORTED", mediaId });
    } catch (e) {
      result.failed.push({ filename: a.originalFilename, error: (e as Error).message });
      result.outcomes.push({ path: a.path, status: "FAILED", error: (e as Error).message });
    }
  }

  if (input.finalize !== false) {
    const anySuspect = result.imported.some((m) => m.timeStatus === "SUSPECT");
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { status: anySuspect ? "REVIEW" : "DONE" }, // REVIEW = user must look at suspect times first
    });
    await rebuildEvents(prisma, deployment.id);
    await ensureBatchName(prisma, batch.id);
  }
  return result;
}

/**
 * Close a batch that was filled file by file: re-evaluate the whole deployment (so the "far from the
 * rest" check sees every file, not one at a time), regroup events, and set REVIEW when anything is suspect.
 */
export async function finishBatch(prisma: PrismaClient, batchId: string) {
  const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
  if (batch.deploymentId) await recomputeDeploymentTimes(prisma, batch.deploymentId);
  await ensureBatchName(prisma, batchId);
  const media = await prisma.media.findMany({ where: { batchId }, select: { timeStatus: true } });
  const suspect = media.filter((m) => m.timeStatus === "SUSPECT").length;
  await prisma.importBatch.update({ where: { id: batchId }, data: { status: suspect ? "REVIEW" : "DONE" } });
  return { imported: media.length, suspect };
}
