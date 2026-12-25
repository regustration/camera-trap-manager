// Updating the species list from the settings screen: first a preview (nothing written), then apply the very snapshot
// that was previewed. One update at a time, kept in this process's memory: a restart just means previewing again.
import { CATALOG_GROUPS } from "@ctm/core";
import type { PrismaClient } from "@ctm/db";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type CatalogChange, type FetchJson, type ImportReport, type TaxaSnapshot, collectTaxa, httpJson, importSnapshot } from "./taxa-import.ts";

export interface TaxaFiles {
  /** The snapshot that comes with the program. */
  bundled: string;
  /** Where snapshots fetched online are kept, one per day. */
  fetchedDir: string;
}

const DATA = resolve(import.meta.dirname, "../../../../data/taxa");
export const defaultTaxaFiles: TaxaFiles = { bundled: join(DATA, "taicol-vertebrates.json"), fetchedDir: join(DATA, "fetched") };

export type UpdateSource = "online" | "bundled";
export type UpdateStatus = "running" | "ready" | "applying" | "failed";

export interface TaxaUpdate {
  id: string;
  source: UpdateSource;
  status: UpdateStatus;
  /** GBIF look-ups done so far; total 0 while the list itself is still being read. */
  progress: { done: number; total: number };
  error: string | null;
  version: string | null;
  changes: CatalogChange[];
  gbifFailed: number;
}

/** A refusal the person can act on. */
export class UpdateError extends Error {}

export const versionOf = (snap: TaxaSnapshot) => `TaiCOL ${snap.fetchedAt.slice(0, 10)}`;

/** One line of the update history. userId is null for the command line. */
export async function logTaxaImport(prisma: PrismaClient, userId: string | null, source: UpdateSource | "cli", version: string, r: ImportReport) {
  const changes: Record<string, number> = {};
  for (const c of r.changes) changes[c.kind] = (changes[c.kind] ?? 0) + 1;
  await prisma.auditLog.create({ data: { userId, action: "taxa.import", entity: "TaxonCatalog", detail: { source, version, total: r.total, changes } } });
}

export function createTaxaUpdater(prisma: PrismaClient, opts: { fetchJson?: FetchJson; files?: TaxaFiles } = {}) {
  const files = opts.files ?? defaultTaxaFiles;
  const fetchJson = opts.fetchJson ?? httpJson;
  let job: (TaxaUpdate & { snapshot: TaxaSnapshot | null; fingerprint: string }) | null = null;

  /** Changes whenever the list is written (here or by the command line). */
  async function fingerprint() {
    const r = await prisma.taxonCatalog.aggregate({ _count: true, _max: { importedAt: true } });
    return `${r._count}:${r._max.importedAt?.toISOString() ?? ""}`;
  }

  const view = (): TaxaUpdate | null => {
    if (!job) return null;
    const { snapshot: _s, fingerprint: _f, ...rest } = job;
    return rest;
  };

  async function run(mine: NonNullable<typeof job>) {
    const current = () => job === mine;
    try {
      let snap: TaxaSnapshot;
      if (mine.source === "bundled") {
        snap = JSON.parse(await readFile(files.bundled, "utf8")) as TaxaSnapshot;
      } else {
        // once cancelled, every further request fails at once, so the fetch winds down by itself
        const cancellable: FetchJson = (url) => (current() ? fetchJson(url) : Promise.reject(new Error("cancelled")));
        snap = await collectTaxa([...CATALOG_GROUPS], {
          fetchJson: cancellable,
          onProgress: (done, total) => (mine.progress = { done, total }),
        });
        if (!current()) return;
        await mkdir(files.fetchedDir, { recursive: true });
        await writeFile(join(files.fetchedDir, `taicol-${snap.fetchedAt.slice(0, 10)}.json`), JSON.stringify(snap), "utf8");
      }
      // A source answering with a fraction of the list would otherwise delete most of it.
      const have = await prisma.taxonCatalog.count();
      if (!snap.taxa.length || snap.taxa.length < have / 2) {
        throw new UpdateError(`取得的名錄只有 ${snap.taxa.length} 筆（目前 ${have} 筆），看起來不完整，已中止。`);
      }
      const before = await fingerprint();
      const r = await importSnapshot(prisma, snap, versionOf(snap), { dryRun: true });
      Object.assign(mine, { snapshot: snap, fingerprint: before, version: versionOf(snap), changes: r.changes, gbifFailed: r.gbifFailed, status: "ready" });
    } catch (e) {
      mine.status = "failed";
      mine.error =
        e instanceof UpdateError ? e.message : mine.source === "online" ? "無法取得 TaiCOL 資料，請確認網路後再試。" : "讀不到程式附的快照檔。";
      if (!(e instanceof UpdateError)) console.error("taxa update failed", e);
    }
  }

  return {
    current: view,
    start(source: UpdateSource): TaxaUpdate {
      if (job?.status === "running" || job?.status === "applying") throw new UpdateError("已經有一個更新正在進行");
      job = { id: randomUUID(), source, status: "running", progress: { done: 0, total: 0 }, error: null, version: null, changes: [], gbifFailed: 0, snapshot: null, fingerprint: "" };
      void run(job);
      return view()!;
    },
    /** Cancel a running preview, or throw away a finished one. */
    discard(id: string) {
      if (job?.id !== id) return;
      if (job.status === "applying") throw new UpdateError("正在寫入，無法取消");
      job = null;
    },
    async apply(id: string, userId: string): Promise<{ version: string }> {
      const mine = job;
      if (!mine || mine.id !== id || mine.status !== "ready" || !mine.snapshot) throw new UpdateError("這份預覽已經失效，請重新預覽");
      mine.status = "applying";
      try {
        if ((await fingerprint()) !== mine.fingerprint) {
          job = null;
          throw new UpdateError("預覽之後名錄已經變動，請重新預覽");
        }
        const version = mine.version!;
        const r = await importSnapshot(prisma, mine.snapshot, version);
        await logTaxaImport(prisma, userId, mine.source, version, r);
        job = null;
        return { version };
      } catch (e) {
        mine.status = "ready";
        throw e;
      }
    },
  };
}
