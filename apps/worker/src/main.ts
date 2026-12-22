import { LocalStorage } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { assertPublicModeSafe, inboxConfig, r2FromEnv, runInboxProcessor, runInboxScanner, sameDiskWarning } from "@ctm/services";
import { resolve } from "node:path";
import { closeOcr } from "./ocr.ts";
import { runProxySyncLoop } from "./proxy-sync-loop.ts";
import { runLoop } from "./runner.ts";

// PUBLIC_MODE=true refuses to start if the inbox is configured (throws, process exits).
assertPublicModeSafe("worker");

const prisma = createPrisma();
const storage = new LocalStorage(process.env.STORAGE_DIR ?? resolve(process.cwd(), "../../.storage"));
const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 1));
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

const stop = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log(`${sig}: finishing the current job, then exiting`);
    stop.abort();
  });
}

log(`worker started (concurrency ${concurrency}, storage ${storage.root})`);

// The inbox (folder watched for dropped SD card files) is optional: no INBOX_DIR, no scanning.
const inbox = inboxConfig();
const loops: Promise<void>[] = [runLoop({ prisma, storage, log }, { signal: stop.signal, concurrency })];
if (inbox) {
  log(`inbox on: ${inbox.dir} (scan every ${inbox.scanSec}s, file settled after ${inbox.settleSec}s)`);
  const warn = await sameDiskWarning(inbox.dir, storage.root);
  if (warn) log(`warning: ${warn}`);
  const deps = { prisma, storage, cfg: inbox, signal: stop.signal, log };
  loops.push(runInboxScanner(deps), runInboxProcessor(deps));
} else {
  log("inbox off (INBOX_DIR is not set)");
}
// Browser versions go to R2 when it is configured; without it they are played from this machine.
const r2 = r2FromEnv("WRITE");
if (r2) {
  log("R2 upload on");
  loops.push(runProxySyncLoop({ prisma, storage, store: r2, signal: stop.signal, log }));
} else {
  log("R2 upload off (R2_WRITE_* is not set)");
}
await Promise.all(loops);
await closeOcr();
await prisma.$disconnect();
log("worker stopped");
