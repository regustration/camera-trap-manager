// Key-video backup: copy the originals of events a person flagged to a second location.
// Only flagged events are copied, never anything automatically (see docs/backup.md).
import type { Storage } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";

export interface VideoBackupResult {
  /** Files that still need copying (dry run) or were copied now. */
  copied: number;
  bytes: number;
  /** Already on the backup disk with the right content: only the database record was missing. */
  alreadyThere: number;
  /** The stored original is gone: nothing to copy from. */
  missing: string[];
  /** Copied but the content did not match the recorded sha256, or another error: the copy was discarded. */
  failed: Array<{ id: string; filename: string; reason: string }>;
}

/**
 * Copy every not-yet-backed-up original of a flagged event into `destDir/<mediaId>.<ext>`.
 * The copy is verified against the sha256 recorded at import before it counts; a bad copy is deleted.
 * Re-running is safe and only does the remaining work.
 */
export async function backupKeyVideos(
  prisma: PrismaClient,
  storage: Storage,
  destDir: string,
  opts: { dryRun?: boolean; now?: () => Date } = {},
): Promise<VideoBackupResult> {
  const now = opts.now ?? (() => new Date());
  const todo = await prisma.media.findMany({
    where: { deletedAt: null, backedUpAt: null, pcloudPath: { not: null }, event: { keepBackup: true } },
    orderBy: { takenAt: "asc" },
    select: { id: true, originalFilename: true, pcloudPath: true, sha256: true, sizeBytes: true },
  });
  const result: VideoBackupResult = { copied: 0, bytes: 0, alreadyThere: 0, missing: [], failed: [] };
  if (!opts.dryRun) await mkdir(destDir, { recursive: true });

  for (const m of todo) {
    const key = m.pcloudPath!;
    if (!(await storage.exists(key))) {
      result.missing.push(m.originalFilename);
      continue;
    }
    const dest = join(destDir, `${m.id}${extname(key).toLowerCase()}`);
    if (opts.dryRun) {
      result.copied++;
      result.bytes += Number(m.sizeBytes);
      continue;
    }
    try {
      const there = await stat(dest).then(
        (s) => s.isFile(),
        () => false,
      );
      if (there) {
        // a previous run copied it but died before the record: trust only a file that checks out
        const h = createHash("sha256");
        for await (const chunk of createReadStream(dest)) h.update(chunk as Buffer);
        if (h.digest("hex") === m.sha256) {
          await prisma.media.update({ where: { id: m.id }, data: { backedUpAt: now() } });
          result.alreadyThere++;
          continue;
        }
      }
      const tmp = join(destDir, `.${randomUUID()}.part`);
      try {
        const h = createHash("sha256");
        const src = storage.open(key);
        src.on("data", (c) => h.update(c));
        await pipeline(src, createWriteStream(tmp));
        if (h.digest("hex") !== m.sha256) throw new Error("複製後內容與匯入時記錄的 sha256 不符");
        await rename(tmp, dest);
      } catch (e) {
        await rm(tmp, { force: true });
        throw e;
      }
      await prisma.media.update({ where: { id: m.id }, data: { backedUpAt: now() } });
      result.copied++;
      result.bytes += Number(m.sizeBytes);
    } catch (e) {
      result.failed.push({ id: m.id, filename: m.originalFilename, reason: (e as Error).message });
    }
  }
  return result;
}
