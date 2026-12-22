// Sends browser versions that are not in R2 yet: new ones, ones whose upload failed, and everything made before R2 was set up.
import type { Storage } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import type { ProxyUploader } from "./object-store.ts";

export interface ProxySyncResult {
  uploaded: number;
  failed: Array<{ mediaId: string; error: string }>;
}

export const pendingProxies = { proxyPath: { not: null }, proxyStoredAt: null } as const;

/** One pass over everything pending. A failed file is reported and left for the next pass; it does not stop the others. */
export async function syncProxies(deps: {
  prisma: PrismaClient;
  storage: Storage;
  store: ProxyUploader;
  signal?: AbortSignal;
  now?: () => Date;
}): Promise<ProxySyncResult> {
  const { prisma, storage, store } = deps;
  if (!storage.localPath) throw new Error("uploading browser versions needs a local storage folder");
  const result: ProxySyncResult = { uploaded: 0, failed: [] };
  let after: string | undefined;
  while (!deps.signal?.aborted) {
    const rows = await prisma.media.findMany({
      where: { ...pendingProxies, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, proxyPath: true, proxySizeBytes: true },
      orderBy: { id: "asc" },
      take: 50,
    });
    if (!rows.length) break;
    for (const m of rows) {
      if (deps.signal?.aborted) break;
      after = m.id;
      try {
        await store.upload(storage.localPath(m.proxyPath!), m.proxyPath!, "video/mp4");
        // Only if the file is still the one just sent: a rebuild in between stays pending.
        const done = await prisma.media.updateMany({
          where: { id: m.id, proxyPath: m.proxyPath, proxySizeBytes: m.proxySizeBytes, proxyStoredAt: null },
          data: { proxyStoredAt: deps.now?.() ?? new Date() },
        });
        result.uploaded += done.count;
      } catch (e) {
        result.failed.push({ mediaId: m.id, error: (e as Error).message });
      }
    }
  }
  return result;
}
