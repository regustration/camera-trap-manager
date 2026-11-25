import { LocalStorage } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { resolve } from "node:path";
import { closeOcr } from "./ocr.ts";
import { runLoop } from "./runner.ts";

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
await runLoop({ prisma, storage, log }, { signal: stop.signal, concurrency });
await closeOcr();
await prisma.$disconnect();
log("worker stopped");
