// Report building blocks, computed from plain data (no database, no network) so the rules are testable.
//   pickFeatured     the best-rated media of each species (default 3), the report's featured photos / videos
//   buildReportText  the first draft of the report text, from the stats snapshot (a person edits it afterwards)
import { type AbundanceMetric, METRIC_LABEL, type ProjectStats, abundance } from "./stats.ts";

export const DEFAULT_PER_SPECIES = 3;

export interface FeaturedCandidate {
  mediaId: string;
  /** null = animal records with no species chosen yet. */
  speciesId: string | null;
  rating: number | null;
  takenAt: Date;
  deleted?: boolean;
}

/**
 * Top `perSpecies` rated media per species: unrated and deleted media never qualify, higher rating first, the
 * more recent one wins a tie (then id, so the result is stable). A species with fewer rated media just gets fewer.
 * The result is grouped by species in order of first appearance in `speciesOrder` (unknown species last).
 */
export function pickFeatured(
  candidates: readonly FeaturedCandidate[],
  speciesOrder: readonly (string | null)[] = [],
  perSpecies = DEFAULT_PER_SPECIES,
): FeaturedCandidate[] {
  const groups = new Map<string | null, FeaturedCandidate[]>();
  for (const c of candidates) {
    if (c.deleted || c.rating === null) continue;
    const list = groups.get(c.speciesId) ?? [];
    list.push(c);
    groups.set(c.speciesId, list);
  }
  const rank = (a: FeaturedCandidate, b: FeaturedCandidate) =>
    (b.rating ?? 0) - (a.rating ?? 0) || b.takenAt.getTime() - a.takenAt.getTime() || a.mediaId.localeCompare(b.mediaId);
  const order = new Map(speciesOrder.map((s, i) => [s, i]));
  return [...groups.entries()]
    .sort(([a], [b]) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER))
    .flatMap(([, list]) => list.sort(rank).slice(0, Math.max(0, perSpecies)));
}

export function defaultReportTitle(projectName: string, from?: string | null, to?: string | null): string {
  const period = from || to ? `（${from ?? "…"} ~ ${to ?? "…"}）` : "";
  return `${projectName} 調查報告${period}`;
}

const fmt = (n: number | null) => (n === null ? "—" : String(n));
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/** Plain-text draft. Numbers come from the snapshot only; the wording is deliberately neutral. */
export function buildReportText(stats: ProjectStats, projectName: string, metric: AbundanceMetric = "RAI"): string {
  const s = stats.summary;
  const m = METRIC_LABEL[metric];
  const index = (detections: number, days: number) => fmt(abundance(metric, detections, days));
  const indexName = metric === "OI" ? "出現指數（OI）" : "相對豐度指數（RAI）";
  const lines: string[] = [];
  lines.push(
    `${projectName}共設置 ${s.deployments} 個相機點位，累計 ${s.cameraDays} 台日的調查努力量，共取得 ${s.files} 個檔案、${s.events} 筆事件。`,
  );
  lines.push(
    `已辨識 ${s.speciesCount} 種動物，獨立偵測（同點位同物種 ${stats.independenceMin} 分鐘內合併計一次）共 ${s.detections} 次，整體${indexName}為 ${index(s.detections, s.cameraDays)}（${m.unit.replace("次/", "每 ").replace("台日", " 台日").replace("小時", " 相機工作小時")}）。`,
  );
  if (s.untaggedEvents > 0) lines.push(`另有 ${s.untaggedEvents} 筆事件尚未標註，統計數字可能隨標註進度變動。`);
  const top = stats.species.filter((x) => x.speciesId !== null).slice(0, 5);
  if (top.length) {
    lines.push("");
    lines.push("偵測次數最多的物種：");
    for (const sp of top) {
      lines.push(
        `・${sp.name}：${sp.detections} 次獨立偵測，${m.short} ${index(sp.detections, s.cameraDays)}，出現於 ${sp.deployments} 個點位（${day(sp.firstSeen)} ~ ${day(sp.lastSeen)}）`,
      );
    }
  }
  const alien = stats.species.filter((x) => x.speciesId !== null && x.alien === true);
  if (alien.length) {
    lines.push("");
    lines.push(
      `本次調查記錄到 ${alien.length} 種外來種動物：${alien.map((x) => `${x.name}（${x.detections} 次獨立偵測，出現於 ${x.deployments} 個點位）`).join("、")}。`,
    );
  }
  if (s.humanEvents || s.vehicleEvents) {
    lines.push("");
    lines.push(`人為活動紀錄：人 ${s.humanEvents} 筆、車輛 ${s.vehicleEvents} 筆。`);
  }
  return lines.join("\n");
}

export interface SpeciesTableRow {
  name: string;
  detections: number;
  /** The abundance index in the chosen metric (RAI or OI). */
  rai: number | null;
  deployments: number;
  /** Alien (non-native) species: the table says so next to the name. */
  alien?: boolean;
}

/** Species of the stats as table rows (named species only, most detected first). */
export function speciesTableRows(stats: ProjectStats, limit = 15, metric: AbundanceMetric = "RAI"): SpeciesTableRow[] {
  return stats.species
    .filter((s) => s.speciesId !== null)
    .slice(0, limit)
    .map((s) => ({ name: s.name, detections: s.detections, rai: abundance(metric, s.detections, stats.summary.cameraDays), deployments: s.deployments, alien: s.alien === true }));
}
