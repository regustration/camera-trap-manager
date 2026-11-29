// Inbox processor: takes batches a person has assigned to a deployment and imports their files
// (hash, probe, dedupe, resolve times, move into storage, create Media + jobs).
// Crash safety rests on one rule: a file's media id is written to the database BEFORE anything is moved, so after a
// crash we can tell exactly how far it got. See docs/inbox-design.md §8.
import { type Storage, newMediaId, originalKey } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { basename, extname } from "node:path";
import { finishBatch, importFiles } from "../import.ts";
import { adopt, restore } from "./adopt.ts";
import type { InboxEntry, InboxSource } from "./source.ts";

export interface ProcessorDeps {
  prisma: PrismaClient;
  source: InboxSource;
  storage: Storage;
  log?: (line: string) => void;
}

export interface ProcessorOpts {
  chunk: number;
  claimTimeoutMin: number;
  now?: () => Date;
}

type Row = { id: string; ref: string; relPath: string; sizeBytes: bigint; mtime: Date; mediaId: string | null };

const entryOf = (r: Row): InboxEntry => ({ ref: r.ref, relPath: r.relPath, sizeBytes: Number(r.sizeBytes), mtimeMs: r.mtime.getTime() });

// ------------------------------------------------------------------ crash recovery

/**
 * Put every file the processor had claimed (RUNNING) of one batch back into a consistent state.
 * `M` = the media id allocated up front, `key` = where the original would be stored.
 *
 *   Media row exists           -> IMPORTED (Media and its jobs are created in one transaction). A leftover source file is a duplicate.
 *   source yes, stored no      -> not moved yet: READY, run again
 *   source yes, stored yes     -> copy across disks died halfway: delete the stored copy, READY
 *   source no,  stored yes     -> moved but no Media row: move it back, READY
 *   source no,  stored no      -> someone took the file away while we worked: FAILED "missing"
 */
export async function recoverBatchFiles(deps: ProcessorDeps, batchId: string): Promise<number> {
  const { prisma, source, storage } = deps;
  const rows = await prisma.inboxFile.findMany({
    where: { batchId, state: "RUNNING" },
    select: { id: true, ref: true, relPath: true, sizeBytes: true, mtime: true, mediaId: true },
  });
  for (const r of rows) {
    const entry = entryOf(r);
    const inSource = await source.exists(entry);
    if (!r.mediaId) {
      // Claimed but the id was never written: nothing was moved.
      await prisma.inboxFile.update({ where: { id: r.id }, data: { state: inSource ? "READY" : "FAILED", error: inSource ? null : "missing" } });
      continue;
    }
    const key = originalKey(r.mediaId, extname(r.relPath));
    if (await prisma.media.findUnique({ where: { id: r.mediaId }, select: { id: true } })) {
      if (inSource) await source.quarantine(entry, "duplicate", batchId);
      await prisma.inboxFile.update({ where: { id: r.id }, data: { state: "IMPORTED", error: null } });
      continue;
    }
    const stored = await storage.exists(key);
    if (inSource && stored) await storage.remove(key);
    else if (!inSource && stored) await restore(source, storage, entry, key);
    else if (!inSource && !stored) {
      await prisma.inboxFile.update({ where: { id: r.id }, data: { state: "FAILED", error: "missing", mediaId: null } });
      continue;
    }
    await prisma.inboxFile.update({ where: { id: r.id }, data: { state: "READY", mediaId: null, error: null } });
  }
  return rows.length;
}

/** Batches left PROCESSING by a worker that stopped heartbeating go back to ASSIGNED, with their files repaired. */
export async function recoverCrashedBatches(deps: ProcessorDeps, opts: ProcessorOpts): Promise<number> {
  const now = opts.now?.() ?? new Date();
  const cutoff = new Date(now.getTime() - opts.claimTimeoutMin * 60_000);
  const stale = await deps.prisma.importBatch.findMany({
    where: { status: "PROCESSING", source: batchSource(deps.source), OR: [{ heartbeatAt: { lt: cutoff } }, { heartbeatAt: null }] },
    select: { id: true },
  });
  let recovered = 0;
  for (const b of stale) {
    // Conditional: a live worker that heartbeated in the meantime keeps its batch.
    const r = await deps.prisma.importBatch.updateMany({
      where: { id: b.id, status: "PROCESSING", OR: [{ heartbeatAt: { lt: cutoff } }, { heartbeatAt: null }] },
      data: { status: "ASSIGNED" },
    });
    if (r.count !== 1) continue;
    const files = await recoverBatchFiles(deps, b.id);
    deps.log?.(`inbox: recovered batch ${b.id} (${files} file(s) were in progress)`);
    recovered++;
  }
  return recovered;
}

const batchSource = (s: InboxSource) => (s.kind === "LOCAL" ? "LOCAL_INBOX" : "PCLOUD_INBOX");

// ------------------------------------------------------------------ processing

/** Hand `fn` real paths for all entries at once (a remote source downloads each to a temp file for the duration). */
async function withPaths<T>(source: InboxSource, entries: InboxEntry[], fn: (paths: string[]) => Promise<T>): Promise<T> {
  const paths: string[] = [];
  const go = (i: number): Promise<T> =>
    i === entries.length
      ? fn(paths)
      : source.withLocalFile(entries[i]!, (p) => {
          paths.push(p);
          return go(i + 1);
        });
  return go(0);
}

async function claimBatch(prisma: PrismaClient, source: InboxSource, now: Date): Promise<string | null> {
  // Only batches that have something to do: a READY file, or nothing left to wait for (then it just needs finishing).
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "ImportBatch" SET "status" = 'PROCESSING', "heartbeatAt" = ${now}
    WHERE "id" = (
      SELECT b."id" FROM "ImportBatch" b
      WHERE b."status" = 'ASSIGNED' AND b."source" = ${batchSource(source)}
        AND (
          EXISTS (SELECT 1 FROM "InboxFile" f WHERE f."batchId" = b."id" AND f."state" = 'READY')
          OR NOT EXISTS (SELECT 1 FROM "InboxFile" f WHERE f."batchId" = b."id" AND f."state" IN ('SEEN', 'READY', 'RUNNING'))
        )
      ORDER BY b."assignedAt", b."createdAt"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return rows[0]?.id ?? null;
}

/** Import one chunk of READY files. Returns how many files it handled. */
async function processChunk(deps: ProcessorDeps, batch: { id: string; deploymentId: string }, chunk: number): Promise<number> {
  const { prisma, source, storage } = deps;
  const ready = await prisma.inboxFile.findMany({
    where: { batchId: batch.id, state: "READY" },
    orderBy: [{ relPath: "asc" }],
    take: chunk,
    select: { id: true, ref: true, relPath: true, sizeBytes: true, mtime: true, mediaId: true },
  });

  // Claim each file and write its media id down FIRST. Conditional on READY: if the scanner saw the file change in
  // the meantime (back to SEEN), we leave it for the next round.
  const claimed: Array<Row & { mediaId: string }> = [];
  for (const r of ready) {
    const mediaId = newMediaId();
    const c = await prisma.inboxFile.updateMany({ where: { id: r.id, state: "READY" }, data: { state: "RUNNING", mediaId, error: null } });
    if (c.count === 1) claimed.push({ ...r, mediaId });
  }
  if (!claimed.length) return 0;

  const entries = claimed.map(entryOf);
  const outcome = await withPaths(source, entries, async (paths) => {
    const byPath = new Map(paths.map((p, i) => [p, { row: claimed[i]!, entry: entries[i]! }]));
    const res = await importFiles(
      { prisma, storage },
      {
        deploymentId: batch.deploymentId,
        paths,
        batchId: batch.id,
        finalize: false,
        countFiles: false,
        mediaIds: Object.fromEntries(paths.map((p, i) => [p, claimed[i]!.mediaId])),
        originalNames: Object.fromEntries(paths.map((p, i) => [p, basename(claimed[i]!.relPath)])),
        store: async (f, key) => adopt(source, storage, byPath.get(f.path)!.entry, key),
        unstore: async (f, key) => restore(source, storage, byPath.get(f.path)!.entry, key),
      },
    );
    return res.outcomes.map((o) => ({ ...o, ...byPath.get(o.path)! }));
  });

  for (const o of outcome) {
    const { row, entry } = o;
    if (o.status === "IMPORTED") {
      await prisma.inboxFile.update({ where: { id: row.id }, data: { state: "IMPORTED" } });
    } else if (o.status === "DUPLICATE") {
      await source.quarantine(entry, "duplicate", batch.id);
      await prisma.inboxFile.update({ where: { id: row.id }, data: { state: "DUPLICATE" } });
    } else {
      // A failed file does not block the others. If it is already gone there is nothing to quarantine.
      let error = o.error;
      if (await source.exists(entry)) {
        try {
          await source.quarantine(entry, "failed", batch.id);
        } catch (e) {
          error += ` (and could not move it to quarantine: ${(e as Error).message})`;
        }
      }
      await prisma.inboxFile.update({ where: { id: row.id }, data: { state: "FAILED", error, mediaId: null } });
    }
  }
  return claimed.length;
}

/**
 * One round of work: repair crashed batches, claim one assigned batch, import all its READY files chunk by chunk,
 * then either finish it (nothing left to wait for) or hand it back until its remaining files have settled.
 * Returns "idle" when there was nothing to do.
 */
export async function processOnce(deps: ProcessorDeps, opts: ProcessorOpts): Promise<"idle" | "worked"> {
  const { prisma, source } = deps;
  const now = () => opts.now?.() ?? new Date();
  await recoverCrashedBatches(deps, opts);

  const id = await claimBatch(prisma, source, now());
  if (!id) return "idle";
  const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id }, select: { id: true, deploymentId: true } });
  if (!batch.deploymentId) throw new Error(`batch ${id} is ASSIGNED without a deployment`);
  const job = { id: batch.id, deploymentId: batch.deploymentId };

  try {
    for (;;) {
      const n = await processChunk(deps, job, opts.chunk);
      await prisma.importBatch.update({ where: { id }, data: { heartbeatAt: now() } });
      if (n === 0) break;
      deps.log?.(`inbox: batch ${id}: ${n} file(s) processed`);
    }
  } catch (e) {
    // Do not make everyone wait for the stale timeout: repair now, give the batch back, and let the caller log it.
    await prisma.importBatch.updateMany({ where: { id, status: "PROCESSING" }, data: { status: "ASSIGNED" } });
    await recoverBatchFiles(deps, id).catch(() => undefined);
    throw e;
  }

  const open = await prisma.inboxFile.groupBy({ by: ["state"], where: { batchId: id, state: { in: ["SEEN", "READY", "RUNNING"] } }, _count: true });
  if (open.length === 0) {
    const r = await finishBatch(prisma, id);
    deps.log?.(`inbox: batch ${id} finished: ${r.imported} imported, ${r.suspect} suspect`);
  } else {
    // Some files are still being copied. Give the batch back; the scanner will mark them READY later.
    await prisma.importBatch.updateMany({ where: { id, status: "PROCESSING" }, data: { status: "ASSIGNED" } });
  }
  return "worked";
}
