// The two background loops the worker runs when INBOX_DIR is set: scan for new files, process assigned batches.
import type { Storage } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { stat } from "node:fs/promises";
import { createBackpressure } from "./backpressure.ts";
import { LocalInbox } from "./local-inbox.ts";
import { processOnce } from "./processor.ts";
import { scanInbox } from "./scanner.ts";
import type { InboxConfig } from "./source.ts";

interface LoopDeps {
  prisma: PrismaClient;
  storage: Storage;
  cfg: InboxConfig;
  signal: AbortSignal;
  log: (line: string) => void;
}

function sleeper(signal: AbortSignal) {
  return (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const t = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
    });
}

/** Warn when moving a file from the inbox to storage means copying it (different disks): slower and needs double the space. */
export async function sameDiskWarning(inboxDir: string, storageDir: string | undefined): Promise<string | null> {
  if (!storageDir) return null;
  const [a, b] = await Promise.all([stat(inboxDir).catch(() => null), stat(storageDir).catch(() => null)]);
  if (a && b && a.dev !== b.dev) {
    return `INBOX_DIR and STORAGE_DIR are on different disks: importing will copy every file instead of moving it (slower, needs room for both copies)`;
  }
  return null;
}

export async function runInboxScanner({ prisma, cfg, signal, log }: LoopDeps): Promise<void> {
  const source = new LocalInbox(cfg.dir);
  const sleep = sleeper(signal);
  let lastWarnings = "";
  while (!signal.aborted) {
    try {
      const r = await scanInbox({ prisma, source }, { settleSec: cfg.settleSec });
      if (r.added || r.becameReady || r.disappeared || r.batchesDeleted) {
        log(`inbox scan: ${r.added} new, ${r.becameReady} ready, ${r.changed} changed, ${r.disappeared} gone, ${r.batchesDeleted} empty batch(es) removed`);
      }
      const w = r.warnings.join("\n");
      if (w !== lastWarnings) {
        for (const line of r.warnings) log(`inbox warning: ${line}`);
        lastWarnings = w;
      }
    } catch (e) {
      log(`inbox scan error: ${(e as Error).message}`); // folder missing, drive not mounted, database briefly down...
    }
    await sleep(cfg.scanSec * 1000);
  }
}

export async function runInboxProcessor({ prisma, storage, cfg, signal, log }: LoopDeps): Promise<void> {
  const source = new LocalInbox(cfg.dir);
  const sleep = sleeper(signal);
  const bp = cfg.backpressure ? createBackpressure(prisma, cfg.backpressure, log) : null;
  while (!signal.aborted) {
    let result: "idle" | "worked" = "idle";
    try {
      if (bp && (await bp.paused())) {
        await sleep(cfg.processSec * 1000); // files already claimed were finished above; no new ones until it drains
        continue;
      }
      result = await processOnce({ prisma, source, storage, log }, { chunk: cfg.chunk, claimTimeoutMin: cfg.claimTimeoutMin });
    } catch (e) {
      log(`inbox processor error: ${(e as Error).message}`);
    }
    if (result === "idle") await sleep(cfg.processSec * 1000);
  }
}
