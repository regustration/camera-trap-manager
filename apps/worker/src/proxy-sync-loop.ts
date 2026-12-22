// Runs beside the job runner, so a slow or failing upload never holds up thumbnails or marks a playable video as failed.
import { syncProxies } from "@ctm/services";
import { setTimeout as sleep } from "node:timers/promises";

export async function runProxySyncLoop(
  deps: Parameters<typeof syncProxies>[0] & { signal: AbortSignal; log: (line: string) => void },
  everyMs = 30_000,
): Promise<void> {
  while (!deps.signal.aborted) {
    try {
      const r = await syncProxies(deps);
      if (r.uploaded) deps.log(`R2: uploaded ${r.uploaded} browser version(s)`);
      if (r.failed.length) deps.log(`R2: ${r.failed.length} upload(s) failed, will try again; first: ${r.failed[0]!.error}`);
    } catch (e) {
      deps.log(`R2 sync error: ${(e as Error).message}`);
    }
    await sleep(everyMs, undefined, { signal: deps.signal }).catch(() => {});
  }
}
