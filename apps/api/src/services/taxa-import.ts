// Build the species reference list (TaxonCatalog) from TaiCOL, with the matching GBIF key.
//
// Two steps, so the slow, network part can be kept and replayed:
//   1. collectTaxa  — ask TaiCOL for the species, ask GBIF for each one's key, and return a "snapshot" (plain JSON).
//   2. importSnapshot — apply the key rules to a snapshot and upsert it. Needs no network.
// The decisions (which GBIF key is safe) are made in step 2 from the raw GBIF answers stored in the snapshot, so
// changing a rule never needs another round of requests.
import {
  type CatalogEntry,
  type GbifMatch,
  type GbifOutcome,
  type TaicolTaxon,
  buildSearchKey,
  decideGbif,
  includeTaicolTaxon,
  toCatalogEntry,
} from "@ctm/core";
import type { PrismaClient } from "@ctm/db";

export type FetchJson = (url: string) => Promise<unknown>;

export interface TaxaSnapshot {
  source: string; // where the data came from, for the attribution
  fetchedAt: string;
  groups: string[];
  taxa: Array<{ entry: CatalogEntry; gbif: GbifMatch | null }>;
}

const TAICOL = "https://api.taicol.tw/v2/taxon";
const GBIF = "https://api.gbif.org/v1/species/match";
const PAGE = 300; // the API's maximum

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An answer that was not 2xx. A 4xx will not change by asking again, so it is not retried. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

/** GET a JSON document, retrying a few times (public APIs now and then time out). */
export const httpJson: FetchJson = async (url) => {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { "user-agent": "camera-trap-manager taxa import" } });
      if (res.ok) return await res.json();
      last = new HttpError(res.status, url);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw last;
    } catch (e) {
      if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
      last = e;
    }
    await sleep(700 * (attempt + 1));
  }
  throw last instanceof Error ? last : new Error(String(last));
};

interface TaicolPage {
  info: { total: number };
  data: TaicolTaxon[];
}

/** Every accepted species and subspecies of the given groups (e.g. "Mammalia", "Aves", "Reptilia", "Amphibia") that live in Taiwan. */
export async function fetchTaicol(groups: string[], fetchJson: FetchJson = httpJson, log: (s: string) => void = () => {}): Promise<TaicolTaxon[]> {
  const out = new Map<string, TaicolTaxon>();
  for (const group of groups) {
    for (const rank of ["Species", "Subspecies"]) {
      let seen = 0;
      for (let offset = 0; ; offset += PAGE) {
        const url = `${TAICOL}?taxon_group=${encodeURIComponent(group)}&rank=${rank}&is_in_taiwan=true&limit=${PAGE}&offset=${offset}`;
        const page = (await fetchJson(url)) as TaicolPage;
        for (const t of page.data) if (includeTaicolTaxon(t)) out.set(t.taxon_id, t);
        seen += page.data.length;
        if (!page.data.length || seen >= page.info.total) break;
      }
      log(`TaiCOL ${group} ${rank}: ${seen}`);
    }
  }
  return [...out.values()];
}

/** GBIF's answer for one scientific name; null when the request fails (the entry then simply has no key). */
export async function matchGbif(name: string, fetchJson: FetchJson = httpJson): Promise<GbifMatch | null> {
  try {
    const m = (await fetchJson(`${GBIF}?name=${encodeURIComponent(name)}&kingdom=Animalia`)) as GbifMatch;
    return {
      usageKey: m.usageKey ?? null,
      acceptedUsageKey: m.acceptedUsageKey ?? null,
      matchType: m.matchType ?? null,
      status: m.status ?? null,
      rank: m.rank ?? null,
      canonicalName: m.canonicalName ?? null,
    };
  } catch {
    return null;
  }
}

export async function collectTaxa(
  groups: string[],
  opts: { fetchJson?: FetchJson; concurrency?: number; log?: (s: string) => void; onProgress?: (done: number, total: number) => void } = {},
): Promise<TaxaSnapshot> {
  const fetchJson = opts.fetchJson ?? httpJson;
  const log = opts.log ?? (() => {});
  const entries = (await fetchTaicol(groups, fetchJson, log)).map(toCatalogEntry);
  const taxa: TaxaSnapshot["taxa"] = new Array(entries.length);
  opts.onProgress?.(0, entries.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < entries.length) {
      const i = next++;
      taxa[i] = { entry: entries[i]!, gbif: await matchGbif(entries[i]!.scientificName, fetchJson) };
      if (++done % 200 === 0) log(`GBIF ${done}/${entries.length}`);
      opts.onProgress?.(done, entries.length);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 6 }, worker));
  return { source: "TaiCOL API v2 (https://taicol.tw), GBIF species/match (https://api.gbif.org)", fetchedAt: new Date().toISOString(), groups, taxa };
}

export interface ImportReport {
  total: number;
  created: number;
  updated: number;
  /** From an earlier import but not in this snapshot (e.g. the filter got stricter) and used by no project: deleted. */
  removed: number;
  /** Not in this snapshot, but a project's species points at them: kept, so its export keeps the classification. */
  keptInUse: number;
  /** Already listed, but GBIF did not answer this time: the earlier key is kept. */
  gbifFailed: number;
  byOutcome: Record<GbifOutcome, number>;
  /** Entries without a safe GBIF key, for a person to look at. */
  review: Array<{ taicolId: string; scientificName: string; commonNameZh: string | null; rank: string; outcome: GbifOutcome; gbifRank: string | null; gbifMatchType: string | null }>;
  /** What this import changes (entries, names, protection level, IUCN, GBIF key), for a person to check against the official notice. */
  changes: CatalogChange[];
}

export type ChangeKind = "LEVEL_CHANGED" | "IUCN_CHANGED" | "NAME_CHANGED" | "COMMON_CHANGED" | "GBIF_CHANGED" | "NEW_PROTECTED" | "ADDED" | "REMOVED" | "KEPT_IN_USE";

// a type alias (not an interface) so it can be handed to toCsv
export type CatalogChange = {
  kind: ChangeKind;
  taicolId: string;
  scientificName: string;
  commonNameZh: string | null;
  from: string | null;
  to: string | null;
  /** How many project species point at this entry (their displayed level changes with it). */
  projectsUsing: number;
};

/** A real import is one transaction: a failure part way leaves the list as it was. */
export async function importSnapshot(prisma: PrismaClient, snap: TaxaSnapshot, sourceVersion: string, opts: { dryRun?: boolean } = {}): Promise<ImportReport> {
  if (opts.dryRun === true) return applySnapshot(prisma, snap, sourceVersion, true);
  return prisma.$transaction((tx) => applySnapshot(tx, snap, sourceVersion, false), { maxWait: 10_000, timeout: 300_000 });
}

type Db = Pick<PrismaClient, "taxonCatalog" | "species">;

async function applySnapshot(prisma: Db, snap: TaxaSnapshot, sourceVersion: string, dry: boolean): Promise<ImportReport> {
  const before = new Map(
    (await prisma.taxonCatalog.findMany({ select: { taicolId: true, scientificName: true, commonNameZh: true, protectedLevel: true, iucn: true, gbifKey: true, gbifMatch: true } })).map((r) => [r.taicolId, r]),
  );
  const existing = new Set(before.keys());
  const usage = new Map<string, number>();
  for (const g of await prisma.species.groupBy({ by: ["taicolId"], where: { taicolId: { not: null } }, _count: { _all: true } })) usage.set(g.taicolId!, g._count._all);
  const changes: CatalogChange[] = [];
  const report: ImportReport = {
    total: snap.taxa.length,
    created: 0,
    updated: 0,
    removed: 0,
    keptInUse: 0,
    gbifFailed: 0,
    byOutcome: { EXACT: 0, SYNONYM: 0, REVIEW: 0, NONE: 0 },
    review: [],
    changes,
  };
  const inSnapshot = new Set<string>();

  for (const { entry, gbif } of snap.taxa) {
    inSnapshot.add(entry.taicolId);
    const old = before.get(entry.taicolId);
    // null = the request failed (a "no match" answer is an object): do not wipe a key over a network problem
    const unanswered = gbif === null && old !== undefined && old.scientificName === entry.scientificName;
    if (unanswered) report.gbifFailed++;
    const { gbifKey, gbifMatch } = unanswered ? { gbifKey: old.gbifKey, gbifMatch: (old.gbifMatch ?? "NONE") as GbifOutcome } : decideGbif(entry, gbif);
    report.byOutcome[gbifMatch]++;
    if (gbifKey === null) {
      report.review.push({
        taicolId: entry.taicolId,
        scientificName: entry.scientificName,
        commonNameZh: entry.commonNameZh,
        rank: entry.rank,
        outcome: gbifMatch,
        gbifRank: gbif?.rank ?? null,
        gbifMatchType: gbif?.matchType ?? null,
      });
    }
    const note = (kind: ChangeKind, from: string | null, to: string | null) =>
      changes.push({ kind, taicolId: entry.taicolId, scientificName: entry.scientificName, commonNameZh: entry.commonNameZh, from, to, projectsUsing: usage.get(entry.taicolId) ?? 0 });
    if (old) {
      if ((old.protectedLevel ?? null) !== (entry.protectedLevel ?? null)) note("LEVEL_CHANGED", old.protectedLevel, entry.protectedLevel);
      if ((old.iucn ?? null) !== (entry.iucn ?? null)) note("IUCN_CHANGED", old.iucn, entry.iucn);
      if (old.scientificName !== entry.scientificName) note("NAME_CHANGED", old.scientificName, entry.scientificName);
      if ((old.commonNameZh ?? null) !== (entry.commonNameZh ?? null)) note("COMMON_CHANGED", old.commonNameZh, entry.commonNameZh);
      if (old.gbifKey !== gbifKey) note("GBIF_CHANGED", old.gbifKey?.toString() ?? null, gbifKey?.toString() ?? null);
    } else if (entry.protectedLevel) note("NEW_PROTECTED", null, entry.protectedLevel);
    else note("ADDED", null, null);
    // the search text is rebuilt here, so a change to the normalising rules reaches an old snapshot too
    const data = { ...entry, searchKey: buildSearchKey(entry), gbifKey, gbifMatch, sourceVersion };
    const { taicolId, ...update } = data;
    if (!dry) await prisma.taxonCatalog.upsert({ where: { taicolId }, create: data, update: { ...update, importedAt: new Date() } });
    if (existing.has(taicolId)) report.updated++;
    else report.created++;
  }
  const gone = [...existing].filter((id) => !inSnapshot.has(id));
  if (gone.length) {
    const used = new Set((await prisma.species.findMany({ where: { taicolId: { in: gone } }, select: { taicolId: true } })).map((s) => s.taicolId!));
    const unused = gone.filter((id) => !used.has(id));
    if (!dry) await prisma.taxonCatalog.deleteMany({ where: { taicolId: { in: unused } } });
    report.removed = unused.length;
    report.keptInUse = used.size;
    for (const id of gone) {
      const o = before.get(id)!;
      changes.push({ kind: used.has(id) ? "KEPT_IN_USE" : "REMOVED", taicolId: id, scientificName: o.scientificName, commonNameZh: o.commonNameZh, from: o.protectedLevel, to: null, projectsUsing: usage.get(id) ?? 0 });
    }
  }
  return report;
}
