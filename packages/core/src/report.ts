// Report building blocks, computed from plain data (no database, no network) so the rules are testable.
//   pickFeatured     the best-rated media of each species (default 3), the report's featured photos / videos
//   buildReportText  the first draft of the report text, from the stats snapshot (a person edits it afterwards)
import { type SpeciesMarked, bySpeciesGroup } from "./species-marks.ts";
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

export interface SpeciesTableRow extends SpeciesMarked {
  name: string;
  detections: number;
  /** The abundance index in the chosen metric (RAI or OI). */
  rai: number | null;
  deployments: number;
}

/** Species of the stats as table rows (named species only, most detected first). */
export function speciesTableRows(stats: ProjectStats, limit = 15, metric: AbundanceMetric = "RAI"): SpeciesTableRow[] {
  return stats.species
    .filter((s) => s.speciesId !== null)
    .slice(0, limit)
    .map((s) => ({ name: s.name, detections: s.detections, rai: abundance(metric, s.detections, stats.summary.cameraDays), deployments: s.deployments, alien: s.alien === true, group: s.group, protectedLevel: s.protectedLevel ?? null }));
}

// ---------------------------------------------------------------- topic paragraphs for the text editor

export interface ReportSection {
  key: string;
  label: string;
  /** Markdown to put into the report text: a "### " heading and what the statistics say about the topic. */
  text: string;
}

const list = (lines: readonly string[]) => lines.map((l) => `・${l}`).join("\n");

/**
 * Ready-made paragraphs by topic, filled from the snapshot. A topic with nothing to say is left out. They are starting
 * points: the person edits them like any other text.
 */
export function buildReportSections(stats: ProjectStats, metric: AbundanceMetric = "RAI"): ReportSection[] {
  const m = METRIC_LABEL[metric];
  const out: ReportSection[] = [];
  const add = (key: string, label: string, body: string) => out.push({ key, label, text: `### ${label}\n\n${body}` });
  const named = stats.species.filter((x) => x.speciesId !== null);
  const total = named.reduce((a, x) => a + x.detections, 0);
  const share = (n: number) => `${total ? Math.round((n / total) * 100) : 0}%`;

  const prot = named.filter((x) => x.protectedLevel).sort((a, b) => a.protectedLevel!.length - b.protectedLevel!.length || b.detections - a.detections);
  if (prot.length) {
    add("protected", "重點紀錄（保育類）", list(prot.map((x) => `${x.name}（${x.protectedLevel} 級）：${x.detections} 次獨立偵測，出現於 ${x.deployments} 個點位。`)));
  }
  if (named.length && total) {
    const [first, ...rest] = named;
    const next = rest.slice(0, 3).map((x) => `${x.name}（${x.detections} 次，${share(x.detections)}）`);
    const groups = bySpeciesGroup(named).filter((g) => g.label).map((g) => `${g.label} ${g.rows.length} 種`);
    add(
      "composition",
      "物種組成",
      `${first!.name}是偵測最多的物種：${first!.detections} 次獨立偵測，占 ${share(first!.detections)}。${next.length ? `其次為${next.join("、")}。` : ""}${groups.length ? `依類群分為${groups.join("、")}。` : ""}`,
    );
  }
  const sites = stats.deployments
    .map((d) => ({ d, v: abundance(metric, d.detections, d.cameraDays) }))
    .filter((x): x is { d: (typeof stats.deployments)[number]; v: number } => x.v !== null)
    .sort((a, b) => b.v - a.v);
  if (sites.length > 1) {
    const siteName = (d: (typeof stats.deployments)[number]) => d.locationName ?? d.cameraName;
    const top = sites[0]!;
    const low = sites[sites.length - 1]!;
    const rich = [...stats.deployments].sort((a, b) => b.speciesCount - a.speciesCount)[0]!;
    add("sites", "點位差異", list([
      `${siteName(top.d)}的 ${m.short} 最高（${top.v}），${siteName(low.d)}最低（${low.v}）。`,
      `${siteName(rich)}記錄到的物種最多（${rich.speciesCount} 種）。`,
      "各點位的架設角度、植被與工作天數不同，比較時請一併考量。",
    ]));
  }
  const nightShare = (hours: readonly number[]) => {
    const all = hours.reduce((a, b) => a + b, 0);
    return all ? Math.round((hours.reduce((a, v, h) => a + (h >= 18 || h < 6 ? v : 0), 0) / all) * 100) : 0;
  };
  // Fewer than 10 detections say little about when an animal is active.
  const timed = named.filter((x) => x.hourly.reduce((a, b) => a + b, 0) >= 10).map((x) => ({ name: x.name, night: nightShare(x.hourly) }));
  if (timed.length) {
    const night = timed.filter((x) => x.night >= 70).sort((a, b) => b.night - a.night);
    const day = timed.filter((x) => x.night <= 30);
    const lines = [
      ...(night.length ? [`夜間活動為主（18:00–06:00 的比例）：${night.map((x) => `${x.name} ${x.night}%`).join("、")}。`] : []),
      ...(day.length ? [`白天活動為主：${day.map((x) => x.name).join("、")}。`] : []),
    ];
    if (lines.length) add("activity", "活動時段", list(lines));
  }
  if (stats.monthly.length > 1) {
    const sorted = [...stats.monthly].sort((a, b) => b.detections - a.detections);
    const month = (x: { month: string }) => x.month.replace("-", "/");
    add("season", "季節變化", `獨立偵測最多的月份是 ${month(sorted[0]!)}（${sorted[0]!.detections} 次），最少是 ${month(sorted[sorted.length - 1]!)}（${sorted[sorted.length - 1]!.detections} 次）。各月份的調查努力量可能不同，判讀季節變化前請先核對。`);
  }
  const alien = named.filter((x) => x.alien === true);
  if (alien.length) {
    add("alien", "外來種與人為干擾", list(alien.map((x) => `${x.name}：${x.detections} 次獨立偵測，出現於 ${x.deployments} 個點位。`)));
  }
  add("advice", "經營管理建議", list(["（請依現地狀況填寫建議事項）"]));
  const quality = [
    ...(stats.summary.untaggedEvents > 0 ? [`尚有 ${stats.summary.untaggedEvents} 筆事件未標註，數字可能隨標註進度變動。`] : []),
    "偵測次數不代表個體數，同一隻個體重複入鏡會重複計算。",
    "引用重要紀錄前，請比對原始影像確認辨識結果。",
  ];
  add("quality", "資料品質與限制", list(quality));
  return out;
}
