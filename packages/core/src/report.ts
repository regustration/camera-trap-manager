// Report building blocks, computed from plain data (no database, no network) so the rules are testable.
//   pickFeatured     the best-rated media of each species (default 3), the report's featured photos / videos
//   buildReportText  the first draft of the report text, from the stats snapshot (a person edits it afterwards)
//   buildNotionBlocks the page body as Notion API blocks, split into batches the API accepts
import { type AbundanceMetric, METRIC_LABEL, type ProjectStats, abundance } from "./stats.ts";

export const DEFAULT_PER_SPECIES = 3;
/** Notion accepts at most 100 children per request. */
export const NOTION_MAX_BLOCKS = 100;
/** Notion text content limit per rich_text item. */
const NOTION_TEXT_MAX = 2000;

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

// ---------------------------------------------------------------- Notion blocks

export interface NotionBlock {
  object: "block";
  type: string;
  [key: string]: unknown;
}

const richText = (content: string, link?: string) =>
  chunk(content, NOTION_TEXT_MAX).map((c) => ({ type: "text", text: { content: c, ...(link ? { link: { url: link } } : {}) } }));

function chunk(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

const block = (type: string, body: Record<string, unknown>): NotionBlock => ({ object: "block", type, [type]: body });
const heading = (level: 1 | 2 | 3, text: string) => block(`heading_${level}`, { rich_text: richText(text) });
const paragraph = (text: string) => block("paragraph", { rich_text: richText(text) });
const image = (uploadId: string, caption?: string) =>
  block("image", {
    type: "file_upload",
    file_upload: { id: uploadId },
    ...(caption ? { caption: richText(caption) } : {}),
  });

export interface ReportPageItem {
  speciesId: string | null;
  speciesName: string;
  filename: string;
  type: "VIDEO" | "PHOTO";
  takenAt: Date;
  rating: number | null;
  sizeBytes: number;
  /** Notion file_upload id of the thumbnail; null when the media has none (a text line is shown instead). */
  thumbUploadId: string | null;
  shareUrl: string | null;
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

export interface ReportPageInput {
  title: string;
  bodyText: string;
  /** Per-species statistics shown as a native Notion table under the charts. */
  speciesTable?: readonly SpeciesTableRow[];
  /** Which index the table's abundance column holds. */
  metric?: AbundanceMetric;
  /** file_upload ids of rendered chart PNGs, with captions. */
  charts: ReadonlyArray<{ uploadId: string; caption: string }>;
  items: readonly ReportPageItem[];
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** The whole page body, in display order. Page title goes in the page properties, not here. */
export function buildNotionBlocks(input: ReportPageInput): NotionBlock[] {
  const out: NotionBlock[] = [];
  out.push(heading(2, "調查摘要"));
  for (const para of input.bodyText.split(/\n{2,}/)) if (para.trim()) out.push(paragraph(para.trim()));
  if (input.charts.length) {
    out.push(heading(2, "統計圖表"));
    for (const c of input.charts) out.push(image(c.uploadId, c.caption));
  }
  if (input.speciesTable?.length) {
    out.push(heading(2, "物種統計表"));
    const cell = (text: string, bold = false) => [
      { type: "text", text: { content: text }, ...(bold ? { annotations: { bold: true } } : {}) },
    ];
    const row = (cells: string[], bold = false) => block("table_row", { cells: cells.map((c) => cell(c, bold)) });
    out.push(
      block("table", {
        table_width: 5,
        has_column_header: true,
        has_row_header: false,
        children: [
          row(["排名", "物種", "獨立偵測（次）", `${METRIC_LABEL[input.metric ?? "RAI"].short}（${METRIC_LABEL[input.metric ?? "RAI"].unit}）`, "出現點位（個）"], true),
          ...input.speciesTable.map((s, i) => row([String(i + 1), s.alien ? `${s.name}（外來種）` : s.name, String(s.detections), fmt(s.rai), String(s.deployments)])),
        ],
      }),
    );
    out.push(
      paragraph(
        input.metric === "OI"
          ? "OI（出現指數）＝ 獨立偵測次數 ÷ 相機工作小時 × 1000，用來比較不同物種或點位的相對活動量。"
          : "RAI（相對豐度指數）＝ 獨立偵測次數 ÷ 調查努力量（台日）× 100，用來比較不同物種或點位的相對活動量。",
      ),
    );
  }
  if (input.items.length) {
    out.push(heading(2, "精選影像"));
    out.push(paragraph("下方每筆附原始檔下載連結（pCloud 分享連結）。影片請下載後播放。"));
    const bySpecies = new Map<string | null, ReportPageItem[]>();
    for (const it of input.items) bySpecies.set(it.speciesId, [...(bySpecies.get(it.speciesId) ?? []), it]);
    for (const list of bySpecies.values()) {
      out.push(heading(3, list[0]!.speciesName));
      for (const it of list) {
        if (it.thumbUploadId) out.push(image(it.thumbUploadId));
        const stars = it.rating ? `${"★".repeat(it.rating)} ` : "";
        const label = `${it.type === "VIDEO" ? "影片" : "照片"} ${it.filename}（${day(it.takenAt)}，${formatBytes(it.sizeBytes)}）`;
        out.push(
          block("paragraph", {
            rich_text: [
              ...richText(`${stars}${label} `),
              ...(it.shareUrl ? richText("下載原始檔", it.shareUrl) : richText("（無下載連結）")),
            ],
          }),
        );
      }
    }
  }
  return out;
}

/** Splits blocks into request-sized batches (Notion: ≤100 children per call). */
export function batchBlocks<T>(blocks: readonly T[], size = NOTION_MAX_BLOCKS): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < blocks.length; i += size) out.push(blocks.slice(i, i + size));
  return out;
}
