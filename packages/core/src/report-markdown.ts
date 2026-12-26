// The report's custom markdown (docs/report-viewer-design.md §5): CommonMark plus line directives. Pure functions, so the
// editor, the preview, the publish step and the viewer all use the same rules.
//
//   ::chart{key=species}              a chart (REPORT_CHART_KEYS except speciesTable)
//   ::table{key=speciesTable limit=10} the species table
//   ::media{species="山羌" max=3}      featured media (no attributes = all of them)
//   ::note{type=warn} … ::end          a callout box holding markdown
//   :stat{key=cameraDays}              inline: a number from the snapshot
//
// This file only splits the text into markdown chunks and directives and checks them. Turning a markdown chunk into HTML
// is the viewer's job (markdown-it with raw HTML switched off); nothing here produces HTML.
import { REPORT_CHART_KEYS, type ReportChartKey } from "./report-charts.ts";
import { type AbundanceMetric, type ProjectStats, abundance } from "./stats.ts";

export const SPECIES_TABLE_KEY = "speciesTable";
export const MAX_TABLE_LIMIT = 50;
export const MAX_MEDIA_PER_SPECIES = 12;
export const NOTE_TYPES = ["info", "warn"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];
/** Longest markdown the editor accepts (the whole report is one database row and one HTTP response). */
export const MAX_MARKDOWN_CHARS = 200_000;

export type ReportBlock =
  | { kind: "markdown"; text: string; line: number }
  | { kind: "chart"; key: ReportChartKey; line: number }
  | { kind: "table"; key: typeof SPECIES_TABLE_KEY; limit: number; line: number }
  | { kind: "media"; species: string | null; id: string | null; max: number | null; line: number }
  | { kind: "note"; type: NoteType; blocks: ReportBlock[]; line: number }
  | { kind: "unknown"; name: string; raw: string; line: number };

export interface ReportIssue {
  /** 1-based line in the markdown. */
  line: number;
  severity: "error" | "warning";
  code:
    | "too_long"
    | "unknown_directive"
    | "bad_attribute"
    | "missing_attribute"
    | "unknown_chart"
    | "unclosed_note"
    | "stray_end"
    | "unknown_stat"
    | "unknown_species"
    | "unknown_media";
  message: string;
}

export interface ParsedReport {
  blocks: ReportBlock[];
  issues: ReportIssue[];
}

/** Which statistics `:stat{key=…}` can show. */
export const STAT_KEYS = [
  "deployments",
  "cameraDays",
  "files",
  "events",
  "taggedEvents",
  "untaggedEvents",
  "speciesCount",
  "detections",
  "abundance",
  "independenceMin",
] as const;
export type StatKey = (typeof STAT_KEYS)[number];
const isStatKey = (k: string): k is StatKey => (STAT_KEYS as readonly string[]).includes(k);

// ---------------------------------------------------------------- attribute syntax

/** `{a=1 b="two words"}` → { a: "1", b: "two words" }; null when the text is not valid attribute syntax. */
export function parseAttributes(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  const re = /\s*([A-Za-z][A-Za-z0-9_-]*)=(?:"([^"]*)"|([^\s"{}]+))/y;
  let i = 0;
  const s = text.trim();
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) return null;
    if (m[1]! in out) return null;
    out[m[1]!] = m[2] ?? m[3] ?? "";
    i = re.lastIndex;
  }
  return out;
}

const DIRECTIVE_LINE = /^::([A-Za-z][A-Za-z0-9_-]*)(?:\{(.*)\})?\s*$/;
const FENCE_LINE = /^\s{0,3}(`{3,}|~{3,})/;

const isChartKey = (k: string): k is Exclude<ReportChartKey, "speciesTable"> =>
  k !== SPECIES_TABLE_KEY && (REPORT_CHART_KEYS as readonly string[]).includes(k);

const intAttr = (v: string | undefined, min: number, max: number): number | null => {
  if (v === undefined || !/^\d{1,4}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
};

// ---------------------------------------------------------------- parser

/**
 * Splits the markdown into chunks and directives. Never throws: a broken directive becomes an `unknown` block (the
 * viewer shows a grey box instead of the page failing) and an issue the editor shows. Directives inside fenced code
 * blocks are plain text. `::note` holds markdown and directives up to its `::end`; notes do not nest.
 */
export function parseReportMarkdown(source: string): ParsedReport {
  const issues: ReportIssue[] = [];
  if (source.length > MAX_MARKDOWN_CHARS) {
    issues.push({ line: 1, severity: "error", code: "too_long", message: `內容超過 ${MAX_MARKDOWN_CHARS} 字，請縮短。` });
    return { blocks: [], issues };
  }
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const root: ReportBlock[] = [];
  let target: ReportBlock[] = root;
  let note: Extract<ReportBlock, { kind: "note" }> | null = null;
  let openNoteLine = 0;
  let chunk: string[] = [];
  let chunkStart = 1;
  let fence: string | null = null;

  const flush = () => {
    const text = chunk.join("\n").replace(/^\n+|\n+$/g, "");
    if (text.trim()) target.push({ kind: "markdown", text, line: chunkStart });
    chunk = [];
  };
  const bad = (line: number, code: ReportIssue["code"], message: string, severity: ReportIssue["severity"] = "error") =>
    issues.push({ line, severity, code, message });

  lines.forEach((raw, idx) => {
    const line = idx + 1;
    const fenceMatch = FENCE_LINE.exec(raw);
    if (fenceMatch) {
      const mark = fenceMatch[1]!;
      if (fence === null) fence = mark[0]!.repeat(mark.length);
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    }
    const m = fence === null && !fenceMatch ? DIRECTIVE_LINE.exec(raw) : null;
    if (!m) {
      if (chunk.length === 0) chunkStart = line;
      chunk.push(raw);
      return;
    }
    flush();
    const name = m[1]!;
    const attrs = m[2] === undefined ? {} : parseAttributes(m[2]);
    const unknown = () => target.push({ kind: "unknown", name, raw: raw.trim(), line });

    if (name === "end") {
      if (!note) bad(line, "stray_end", "這裡的 ::end 沒有對應的 ::note。");
      else {
        target = root;
        note = null;
      }
      return;
    }
    if (!["chart", "table", "media", "note"].includes(name)) {
      bad(line, "unknown_directive", `不認得「::${name}」，可用的有 chart、table、media、note。`, "warning");
      unknown();
      return;
    }
    if (attrs === null) {
      bad(line, "bad_attribute", `「${raw.trim()}」的屬性寫法不對，請用 key=值 或 key="有空白的值"。`);
      unknown();
      return;
    }

    if (name === "chart") {
      const key = attrs.key;
      if (!key) bad(line, "missing_attribute", "::chart 需要 key，例如 ::chart{key=species}。");
      else if (key === SPECIES_TABLE_KEY) bad(line, "unknown_chart", "物種統計表請用 ::table{key=speciesTable}。");
      else if (!isChartKey(key)) bad(line, "unknown_chart", `沒有名為「${key}」的圖表。`);
      else {
        target.push({ kind: "chart", key, line });
        return;
      }
      unknown();
    } else if (name === "table") {
      const limit = attrs.limit === undefined ? 15 : intAttr(attrs.limit, 1, MAX_TABLE_LIMIT);
      if (attrs.key !== SPECIES_TABLE_KEY) bad(line, "missing_attribute", "::table 目前只有 key=speciesTable。");
      else if (limit === null) bad(line, "bad_attribute", `limit 要是 1 到 ${MAX_TABLE_LIMIT} 的整數。`);
      else {
        target.push({ kind: "table", key: SPECIES_TABLE_KEY, limit, line });
        return;
      }
      unknown();
    } else if (name === "media") {
      const max = attrs.max === undefined ? null : intAttr(attrs.max, 1, MAX_MEDIA_PER_SPECIES);
      if (attrs.max !== undefined && max === null) bad(line, "bad_attribute", `max 要是 1 到 ${MAX_MEDIA_PER_SPECIES} 的整數。`);
      else if (attrs.id !== undefined && !/^m\d{1,4}$/.test(attrs.id)) bad(line, "bad_attribute", "id 的格式是 m1、m2…。");
      else if (attrs.id !== undefined && attrs.species !== undefined) bad(line, "bad_attribute", "id 和 species 只能擇一。");
      else {
        target.push({ kind: "media", species: attrs.species ?? null, id: attrs.id ?? null, max, line });
        return;
      }
      unknown();
    } else {
      // note
      if (note) {
        bad(line, "bad_attribute", "::note 不能放在另一個 ::note 裡面。");
        unknown();
        return;
      }
      const type = attrs.type ?? "info";
      if (!(NOTE_TYPES as readonly string[]).includes(type)) {
        bad(line, "bad_attribute", `type 只能是 ${NOTE_TYPES.join(" 或 ")}。`);
        unknown();
        return;
      }
      note = { kind: "note", type: type as NoteType, blocks: [], line };
      openNoteLine = line;
      root.push(note);
      target = note.blocks;
    }
  });
  flush();
  if (note) bad(openNoteLine, "unclosed_note", "::note 沒有用 ::end 結尾。");
  return { blocks: root, issues };
}

/** True when a report with these issues must not be published. */
export const hasBlockingIssues = (issues: readonly ReportIssue[]) => issues.some((i) => i.severity === "error");

// ---------------------------------------------------------------- references to the report's own data

export interface ReportRefs {
  /** Ids of the featured media in this report: "m1", "m2"… */
  itemIds: readonly string[];
  /** Species names that have featured media. */
  speciesNames: readonly string[];
}

/** Warns about ::media pointing at nothing, so the editor can say so before the reader sees an empty gap. */
export function checkReportRefs(blocks: readonly ReportBlock[], refs: ReportRefs): ReportIssue[] {
  const out: ReportIssue[] = [];
  const walk = (list: readonly ReportBlock[]) => {
    for (const b of list) {
      if (b.kind === "note") walk(b.blocks);
      else if (b.kind === "media") {
        if (b.id !== null && !refs.itemIds.includes(b.id))
          out.push({ line: b.line, severity: "warning", code: "unknown_media", message: `這份報告沒有精選媒體「${b.id}」。` });
        if (b.species !== null && !refs.speciesNames.includes(b.species))
          out.push({ line: b.line, severity: "warning", code: "unknown_species", message: `「${b.species}」沒有精選媒體。` });
      }
    }
  };
  walk(blocks);
  return out;
}

// ---------------------------------------------------------------- inline statistics

const fmt = (n: number | null) => (n === null ? "—" : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** The value of one statistic, as text; null when the key is not one of STAT_KEYS. */
export function statValue(stats: ProjectStats, key: string, metric: AbundanceMetric = "RAI"): string | null {
  if (!isStatKey(key)) return null;
  const s = stats.summary;
  switch (key) {
    case "abundance":
      return fmt(abundance(metric, s.detections, s.cameraDays));
    case "independenceMin":
      return String(stats.independenceMin);
    default:
      return String(s[key]);
  }
}

/**
 * Replaces `:stat{key=…}` in one markdown chunk with the number. An unknown key stays as written (and is reported by
 * `findUnknownStats`), so a typo is visible instead of silently blank. Inline code (`…`) is left alone.
 */
export function expandStats(text: string, stats: ProjectStats, metric: AbundanceMetric = "RAI"): string {
  return text
    .split(/(`[^`\n]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/:stat\{key=([A-Za-z]+)\}/g, (whole, key: string) => statValue(stats, key, metric) ?? whole),
    )
    .join("");
}

export function findUnknownStats(blocks: readonly ReportBlock[]): ReportIssue[] {
  const out: ReportIssue[] = [];
  const walk = (list: readonly ReportBlock[]) => {
    for (const b of list) {
      if (b.kind === "note") walk(b.blocks);
      else if (b.kind === "markdown") {
        b.text.split("\n").forEach((ln, i) => {
          for (const m of ln.split(/(`[^`\n]*`)/).filter((_, j) => j % 2 === 0).join(" ").matchAll(/:stat\{key=([A-Za-z]+)\}/g))
            if (!isStatKey(m[1]!))
              out.push({ line: b.line + i, severity: "warning", code: "unknown_stat", message: `沒有名為「${m[1]}」的統計數字。` });
        });
      }
    }
  };
  walk(blocks);
  return out;
}

// ---------------------------------------------------------------- draft

/** The report's blocks: the text, one per chart or table, the featured media. The person reorders and removes them. */
export const TEXT_BLOCK = "text";
export const MEDIA_BLOCK = "media";
export type ReportBlockKey = typeof TEXT_BLOCK | ReportChartKey | typeof MEDIA_BLOCK;
/** The usual order: the overview numbers open the report, then the text, the other charts and the media. */
export const REPORT_BLOCK_KEYS: readonly ReportBlockKey[] = ["overview", TEXT_BLOCK, ...REPORT_CHART_KEYS.filter((k) => k !== "overview"), MEDIA_BLOCK];

export interface ReportLayout {
  /** Block keys as the person arranged them; a block not listed keeps its usual place. */
  order: string[];
  /** Text or media taken off the page (a chart is taken off by not being among the report's charts). */
  hidden: string[];
}

export interface ReportSectionBlock {
  key: ReportBlockKey;
  markdown: string;
}

/** The blocks on the page, in the person's order. */
export function orderBlocks(present: readonly ReportBlockKey[], order: readonly string[] = []): ReportBlockKey[] {
  const out = [...new Set(order)].filter((k): k is ReportBlockKey => (present as readonly string[]).includes(k));
  // A block the order does not know goes after the one that usually comes before it.
  present.forEach((k, i) => {
    if (out.includes(k)) return;
    const before = present.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, k);
  });
  return out;
}

/**
 * The report as markdown, block by block. `summary` is the report text (buildReportText's output, edited by the person;
 * its "・" lines become a list).
 */
export function reportSectionBlocks(summary: string, chartKeys: readonly string[], layout?: ReportLayout | null): ReportSectionBlock[] {
  const hidden = new Set(layout?.hidden ?? []);
  const present = REPORT_BLOCK_KEYS.filter((k) =>
    k === TEXT_BLOCK || k === MEDIA_BLOCK ? !hidden.has(k) : chartKeys.includes(k),
  );
  const markdown = (k: ReportBlockKey): string => {
    if (k === TEXT_BLOCK) return `## 摘要與重點發現\n\n${summary.replace(/^・/gm, "- ")}`;
    if (k === MEDIA_BLOCK) return "## 精選影像\n\n::media{}";
    if (k === SPECIES_TABLE_KEY) return `## 物種統計表\n\n::table{key=${SPECIES_TABLE_KEY}}`;
    return `::chart{key=${k}}`;
  };
  return orderBlocks(present, layout?.order).map((key) => ({ key, markdown: markdown(key) }));
}

export function buildReportMarkdown(summary: string, chartKeys: readonly string[], layout?: ReportLayout | null): string {
  return reportSectionBlocks(summary, chartKeys, layout).map((b) => b.markdown).join("\n\n") + "\n";
}
