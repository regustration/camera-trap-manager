// What a reader of the public report page may receive (docs/report-viewer-design.md §4).
//
// The payload is built field by field from a whitelist, never by copying the report row or the snapshot: whatever is not
// named here (coordinates, time zones, database ids, file names, paths, users) cannot reach the public endpoint, however
// the snapshot grows later. The tests serialize a payload made from a snapshot full of such values and look for them.
import { type ReportBlock, type ReportIssue, checkReportRefs, findUnknownStats, hasBlockingIssues, parseReportMarkdown } from "./report-markdown.ts";
import { SPECIES_GROUPS, protectedLevel } from "./species-marks.ts";
import type { AbundanceMetric, DeploymentStat, ProjectStats, SpeciesStat } from "./stats.ts";

export const REPORT_PAYLOAD_VERSION = 1;

/** The part of the statistics snapshot a public page gets. Same shape as ProjectStats, so the chart code takes it as is. */
export type PublicStats = ProjectStats;

export interface PublicReportItem {
  /** Short name inside this report ("m1"…): what ::media{id=…} points at. Not a database id. */
  id: string;
  species: string | null;
  /** Every animal recorded in the file, with how many. Absent in reports published before it was sent. */
  contents?: Array<{ name: string; count: number }>;
  type: "VIDEO" | "PHOTO";
  /** ISO time. */
  takenAt: string;
  /** The thumbnail is served by /public/reports/:token/thumb/<position, starting at 1>. */
  hasThumb: boolean;
  /** pCloud public link of the original file (https only), or null. */
  downloadUrl: string | null;
  sizeBytes: number;
}

export interface ReportPayload {
  v: typeof REPORT_PAYLOAD_VERSION;
  /** +1 on each publish. */
  rev: number;
  title: string;
  projectName: string;
  period: { from: string | null; to: string | null };
  publishedAt: string;
  metric: AbundanceMetric;
  markdown: string;
  stats: PublicStats;
  items: PublicReportItem[];
}

export interface ReportItemInput {
  speciesName: string | null;
  contents?: ReadonlyArray<{ name: string; count: number }>;
  type: "VIDEO" | "PHOTO";
  takenAt: Date | string;
  hasThumb: boolean;
  shareUrl: string | null;
  sizeBytes: number | bigint;
}

export interface ReportPayloadInput {
  title: string;
  projectName: string;
  periodFrom: string | null;
  periodTo: string | null;
  metric: AbundanceMetric;
  markdown: string;
  /** Report.snapshot: dates may be Date objects or ISO strings (it comes back from a JSON column). */
  snapshot: ProjectStats;
  items: readonly ReportItemInput[];
  rev: number;
  publishedAt: Date | string;
}

export class ReportPayloadError extends Error {
  readonly issues: readonly ReportIssue[];
  constructor(message: string, issues: readonly ReportIssue[]) {
    super(message);
    this.name = "ReportPayloadError";
    this.issues = issues;
  }
}

const iso = (d: Date | string): string => new Date(d).toISOString();
const isoOrNull = (d: Date | string | null | undefined): string | null => (d == null ? null : iso(d));
const numbers = (a: readonly number[] | undefined): number[] => (a ?? []).map((n) => (Number.isFinite(n) ? n : 0));

/** Species ids are database ids: they become "s1", "s2"… (null, the unnamed animals, stays null). */
function publicSpecies(s: SpeciesStat, id: string | null): SpeciesStat {
  return {
    speciesId: id,
    name: s.name,
    scientificName: s.scientificName ?? null,
    ...(s.alien === undefined ? {} : { alien: s.alien === true }),
    ...(SPECIES_GROUPS.some((g) => g.key === s.group) ? { group: s.group } : {}),
    ...(s.protectedLevel === undefined ? {} : { protectedLevel: protectedLevel(s.protectedLevel) }),
    events: s.events,
    detections: s.detections,
    individuals: s.individuals,
    deployments: s.deployments,
    firstSeen: iso(s.firstSeen) as unknown as Date,
    lastSeen: iso(s.lastSeen) as unknown as Date,
    rai: s.rai ?? null,
    hourly: numbers(s.hourly),
  };
}

function publicDeployment(d: DeploymentStat, index: number): DeploymentStat {
  return {
    id: `d${index + 1}`,
    cameraName: d.cameraName,
    locationName: d.locationName ?? null,
    latitude: null,
    longitude: null,
    timezone: "",
    cameraDays: d.cameraDays,
    files: d.files,
    events: d.events,
    detections: d.detections,
    speciesCount: d.speciesCount,
    rai: d.rai ?? null,
    top: (d.top ?? []).map((t) => ({ name: t.name, detections: t.detections })),
    effortFrom: isoOrNull(d.effortFrom) as unknown as Date | null,
    effortTo: isoOrNull(d.effortTo) as unknown as Date | null,
    ...(d.effortPeriods ? { effortPeriods: d.effortPeriods.map((x) => ({ from: isoOrNull(x.from) as unknown as Date, to: isoOrNull(x.to) as unknown as Date })) } : {}),
  };
}

/**
 * The public subset of the snapshot. Dates become ISO strings (the chart code reads `Date | string`). Species ids and
 * deployment ids are replaced, coordinates and time zones are dropped.
 */
export function toPublicStats(stats: ProjectStats): PublicStats {
  const ids = new Map<string | null, string | null>([[null, null]]);
  stats.species.forEach((s, i) => {
    if (s.speciesId !== null) ids.set(s.speciesId, `s${i + 1}`);
  });
  const idOf = (id: string | null): string | null => ids.get(id) ?? null;
  const out: PublicStats = {
    independenceMin: stats.independenceMin,
    summary: { ...stats.summary },
    species: stats.species.map((s) => publicSpecies(s, idOf(s.speciesId))),
    deployments: stats.deployments.map((d, i) => publicDeployment(d, i)),
    hourly: numbers(stats.hourly),
    monthly: stats.monthly.map((m) => ({ month: m.month, detections: m.detections })),
  };
  if (stats.accumulation) out.accumulation = stats.accumulation.map((a) => ({ samples: a.samples, mean: a.mean, min: a.min, max: a.max }));
  if (stats.trend) {
    out.trend = {
      months: [...stats.trend.months],
      cameraDays: numbers(stats.trend.cameraDays),
      species: stats.trend.species.map((s) => ({ speciesId: idOf(s.speciesId), name: s.name, detections: numbers(s.detections) })),
    };
  }
  if (stats.cube) {
    out.cube = {
      months: [...stats.cube.months],
      effort: stats.cube.effort.map((row) => numbers(row)),
      rows: stats.cube.rows.map(([s, d, m, h, n]) => numbers([s, d, m, h, n]) as [number, number, number, number, number]),
    };
  }
  return out;
}

const safeDownloadUrl = (u: string | null): string | null => {
  if (!u) return null;
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

/** Checks the markdown against this report's own media and statistics; the same checks the editor shows. */
export function validateReportMarkdown(markdown: string, items: readonly Pick<ReportItemInput, "speciesName">[]): { blocks: ReportBlock[]; issues: ReportIssue[] } {
  const parsed = parseReportMarkdown(markdown);
  const issues = [
    ...parsed.issues,
    ...findUnknownStats(parsed.blocks),
    ...checkReportRefs(parsed.blocks, {
      itemIds: items.map((_, i) => `m${i + 1}`),
      speciesNames: [...new Set(items.map((i) => i.speciesName).filter((n): n is string => n !== null))],
    }),
  ].sort((a, b) => a.line - b.line);
  return { blocks: parsed.blocks, issues };
}

/**
 * Builds the payload for publishing. Throws ReportPayloadError when the markdown has errors (warnings do not stop it:
 * the viewer shows a grey box for what it does not know).
 */
export function buildReportPayload(input: ReportPayloadInput): ReportPayload {
  const { issues } = validateReportMarkdown(input.markdown, input.items);
  if (hasBlockingIssues(issues)) throw new ReportPayloadError("報告內容有錯誤，無法發佈", issues);
  return {
    v: REPORT_PAYLOAD_VERSION,
    rev: input.rev,
    title: input.title,
    projectName: input.projectName,
    period: { from: input.periodFrom ?? null, to: input.periodTo ?? null },
    publishedAt: iso(input.publishedAt),
    metric: input.metric,
    markdown: input.markdown,
    stats: toPublicStats(input.snapshot),
    items: input.items.map((it, i) => ({
      id: `m${i + 1}`,
      species: it.speciesName,
      ...(it.contents?.length ? { contents: it.contents.map((c) => ({ name: c.name, count: c.count })) } : {}),
      type: it.type,
      takenAt: iso(it.takenAt),
      hasThumb: it.hasThumb,
      downloadUrl: safeDownloadUrl(it.shareUrl),
      sizeBytes: Number(it.sizeBytes),
    })),
  };
}
