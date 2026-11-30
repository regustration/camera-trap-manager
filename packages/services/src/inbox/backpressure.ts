// Back-pressure for the inbox processor (docs/split-architecture.md, E4 option C).
//
// pCloud Drive accepts writes at disk speed and uploads at ~5 MB/s, and its cache limit does not apply to files still
// waiting to upload. So a big import fills the cache disk. The processor therefore stops *claiming new files* when too
// much is waiting to upload, and goes on when it has drained. Files already claimed are finished.
//
// "Waiting to upload" is estimated from the size of the Drive's cache folder (PCLOUD_CACHE_DIR) minus what the cache
// holds anyway (PCLOUD_CACHE_BASELINE_GB: the Drive keeps ~5-6 GB of read cache). There is no cloud API call: the
// estimate also counts files merely read, so it can only be too high, which pauses early rather than late.
import type { PrismaClient } from "@ctm/db";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const GB = 1024 ** 3;

export interface BackpressureConfig {
  /** Folder pCloud Drive keeps its cache in. */
  cacheDir: string;
  /** Pause claiming at or above this many bytes waiting to upload. */
  pauseAboveBytes: number;
  /** Bytes the cache holds even when nothing is waiting. */
  baselineBytes: number;
  /** Do not walk the cache folder more often than this. */
  measureEverySec: number;
}

/** null = off: no PCLOUD_CACHE_DIR means nothing to measure (inbox and storage are on an ordinary disk). */
export function backpressureConfig(env: NodeJS.ProcessEnv = process.env): BackpressureConfig | null {
  const cacheDir = env.PCLOUD_CACHE_DIR?.trim();
  if (!cacheDir) return null;
  const gb = (v: string | undefined, dflt: number, min: number) => {
    const n = Number(v);
    return v !== undefined && v !== "" && Number.isFinite(n) && n >= min ? n : dflt;
  };
  return {
    cacheDir,
    pauseAboveBytes: Math.round(gb(env.INBOX_PAUSE_ABOVE_GB, 64, 1) * GB),
    baselineBytes: Math.round(gb(env.PCLOUD_CACHE_BASELINE_GB, 6, 0) * GB),
    measureEverySec: gb(env.INBOX_PAUSE_CHECK_SEC, 30, 1),
  };
}

/** Total size of every file under `dir`. A file that disappears while walking (the Drive evicts it) counts as 0. */
export async function dirSize(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p).catch(() => 0);
    else if (e.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

/** Estimated bytes waiting to upload. */
export const pendingFrom = (cacheBytes: number, baselineBytes: number) => Math.max(0, cacheBytes - baselineBytes);

/**
 * Pause at the threshold, resume only once clearly below it (90%), so it does not flip every check while the
 * Drive drains a few files at a time.
 */
export function shouldPause(pendingBytes: number, thresholdBytes: number, wasPaused: boolean): boolean {
  return wasPaused ? pendingBytes >= thresholdBytes * 0.9 : pendingBytes >= thresholdBytes;
}

export interface Backpressure {
  /** True when claiming new files should wait. Measures at most every `measureEverySec` and records the result. */
  paused(): Promise<boolean>;
}

/**
 * Stateful gate for one processor loop. `measure` is injectable for tests. A failed measurement (folder missing,
 * Drive not running) keeps the previous decision: not knowing is not a reason to stop or to flood.
 */
export function createBackpressure(
  prisma: PrismaClient,
  cfg: BackpressureConfig,
  log: (line: string) => void,
  opts: { measure?: (dir: string) => Promise<number>; now?: () => number } = {},
): Backpressure {
  const measure = opts.measure ?? dirSize;
  const now = opts.now ?? Date.now;
  let paused = false;
  let lastAt = -Infinity;
  return {
    async paused() {
      if (now() - lastAt < cfg.measureEverySec * 1000) return paused;
      lastAt = now();
      let cacheBytes: number;
      try {
        cacheBytes = await measure(cfg.cacheDir);
      } catch (e) {
        log(`back-pressure: cannot measure ${cfg.cacheDir}: ${(e as Error).message}`);
        return paused;
      }
      const pending = pendingFrom(cacheBytes, cfg.baselineBytes);
      const next = shouldPause(pending, cfg.pauseAboveBytes, paused);
      if (next !== paused) {
        const gb = (n: number) => (n / GB).toFixed(1);
        log(
          next
            ? `back-pressure: ~${gb(pending)} GB waiting to upload (limit ${gb(cfg.pauseAboveBytes)} GB): not taking new files until it drains`
            : `back-pressure: ~${gb(pending)} GB waiting to upload: taking new files again`,
        );
      }
      paused = next;
      try {
        const data = { measuredAt: new Date(now()), pendingBytes: BigInt(pending), thresholdBytes: BigInt(cfg.pauseAboveBytes), paused };
        await prisma.cloudSync.upsert({ where: { id: "storage" }, create: { id: "storage", ...data }, update: data });
      } catch (e) {
        log(`back-pressure: cannot record the status: ${(e as Error).message}`); // display only; the decision stands
      }
      return paused;
    },
  };
}
