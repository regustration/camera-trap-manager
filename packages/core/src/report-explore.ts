// What a reader may change on a report chart: which species, which camera site, which form. Nothing is saved: the
// page recomputes the statistics for the choice and draws the same kind of chart again.
import { gridHeatSvg, hourlyChartSvg, monthlyChartSvg, monthlyLineSvg, deploymentChartSvg, speciesChartSvg, trendChartSvg } from "./report-charts.ts";
import { type AbundanceMetric, METRIC_LABEL, type ProjectStats, type SpeciesStat, abundance } from "./stats.ts";

export type ExploreKind = "bar" | "line" | "table";
export type ExploreAxis = "hour" | "month" | "site";

export interface ExploreView {
  /** Indexes into stats.species; null = the chart's usual choice. */
  species: number[] | null;
  /** Index into stats.deployments; null = all sites. */
  site: number | null;
  kind: ExploreKind;
  axis: ExploreAxis;
}

export interface ExploreOptions {
  species: boolean;
  site: boolean;
  kinds: ExploreKind[];
  axes: ExploreAxis[];
}

const TREND_LINES = 5;
export const siteName = (d: { cameraName: string; locationName: string | null }) => d.locationName || d.cameraName;

/** The controls a chart can offer with this data, or null for none. Older statistics lack the breakdown (cube). */
export function exploreOptions(stats: ProjectStats, key: string): ExploreOptions | null {
  if (!stats.species.length) return null;
  const cube = !!stats.cube;
  const site = cube && stats.deployments.length > 1;
  switch (key) {
    case "species":
      return { species: true, site, kinds: ["bar", "table"], axes: [] };
    case "speciesTable":
      return { species: true, site, kinds: [], axes: [] };
    case "hourly":
      return { species: true, site, kinds: [], axes: cube ? (stats.deployments.length > 1 ? ["hour", "month", "site"] : ["hour", "month"]) : [] };
    case "monthly":
      return stats.monthly.length ? { species: cube, site, kinds: ["bar", "line", "table"], axes: [] } : null;
    case "trend":
      return stats.trend?.species.length ? { species: true, site, kinds: [], axes: [] } : null;
    case "deployments":
      return stats.deployments.length ? { species: cube, site: false, kinds: ["bar", "table"], axes: [] } : null;
    default:
      return null;
  }
}

export const defaultView = (): ExploreView => ({ species: null, site: null, kind: "bar", axis: "hour" });

/** The species a chart shows before the reader chooses. */
export function defaultSpecies(stats: ProjectStats, key: string): number[] {
  const all = stats.species.map((_, i) => i);
  if (key === "trend") {
    const names = new Set(stats.trend?.species.map((s) => s.name));
    return all.filter((i) => names.has(stats.species[i]!.name));
  }
  if (key === "hourly") {
    const natives = all.filter((i) => stats.species[i]!.alien !== true).slice(0, 8);
    return [...natives, ...all.filter((i) => stats.species[i]!.alien === true)];
  }
  return all;
}

/**
 * The statistics of the chosen species at the chosen site. Independent detections are counted per species and site, so
 * adding them up is exact. Without the breakdown only the species choice applies.
 */
export function filterStats(stats: ProjectStats, view: Pick<ExploreView, "species" | "site">, metric: AbundanceMetric = "RAI"): ProjectStats {
  const chosen = view.species === null ? null : new Set(view.species);
  const keep = (i: number) => chosen === null || chosen.has(i);
  const cube = stats.cube;
  if (!cube) {
    const species = stats.species.filter((_, i) => keep(i));
    const names = new Set(species.map((s) => s.name));
    return { ...stats, species, ...(stats.trend ? { trend: { ...stats.trend, species: stats.trend.species.filter((s) => names.has(s.name)) } } : {}) };
  }
  const site = view.site;
  const rows = cube.rows.filter(([s, d]) => keep(s) && (site === null || d === site));
  const cameraDays = site === null ? stats.summary.cameraDays : (stats.deployments[site]?.cameraDays ?? 0);
  const zeros = (n: number) => new Array<number>(n).fill(0);

  const per = new Map<number, { n: number; hourly: number[]; months: number[]; deps: Set<number> }>();
  const hourly = zeros(24);
  const months = zeros(cube.months.length);
  for (const [s, d, m, h, n] of rows) {
    const x = per.get(s) ?? { n: 0, hourly: zeros(24), months: zeros(cube.months.length), deps: new Set<number>() };
    x.n += n;
    x.hourly[h]! += n;
    x.months[m]! += n;
    x.deps.add(d);
    per.set(s, x);
    hourly[h]! += n;
    months[m]! += n;
  }
  const species: Array<SpeciesStat & { index: number }> = [...per]
    .map(([i, x]) => ({
      ...stats.species[i]!,
      index: i,
      detections: x.n,
      deployments: x.deps.size,
      hourly: x.hourly,
      rai: abundance("RAI", x.n, cameraDays),
    }))
    .sort((a, b) => b.detections - a.detections || a.index - b.index);

  const effort = cube.months.map((_, m) => cube.effort.reduce((sum, row, d) => sum + (site === null || d === site ? (row[m] ?? 0) : 0), 0));
  const total = rows.reduce((sum, r) => sum + r[4], 0);

  return {
    ...stats,
    summary: { ...stats.summary, cameraDays, detections: total, rai: abundance(metric, total, cameraDays), speciesCount: species.filter((s) => s.speciesId !== null).length },
    species,
    hourly,
    // Every choice keeps the usual month axis, so two views can be compared.
    monthly: stats.monthly.map(({ month }) => ({ month, detections: months[cube.months.indexOf(month)] ?? 0 })),
    trend: {
      months: [...cube.months],
      cameraDays: effort,
      species: species
        .filter((s) => s.speciesId !== null)
        .slice(0, TREND_LINES)
        .map((s) => ({ speciesId: s.speciesId, name: s.name, detections: per.get(s.index)!.months })),
    },
    deployments: stats.deployments
      .map((d, i) => {
        const mine = rows.filter((r) => r[1] === i);
        const n = mine.reduce((sum, r) => sum + r[4], 0);
        return { ...d, detections: n, speciesCount: new Set(mine.map((r) => r[0])).size, rai: abundance("RAI", n, d.cameraDays) };
      })
      .filter((_, i) => site === null || i === site),
  };
}

export type ExploreResult =
  | { type: "svg"; svg: string; note?: string }
  | { type: "speciesTable"; stats: ProjectStats }
  | { type: "table"; head: string[]; rows: Array<Array<string | number | null>> }
  | { type: "empty"; message: string };

/** What to draw for a reader's choice. */
export function exploreChart(stats: ProjectStats, key: string, metric: AbundanceMetric, view: ExploreView): ExploreResult {
  if (view.species !== null && !view.species.length) return { type: "empty", message: "沒有選任何物種。" };
  const data = filterStats(stats, view, metric);
  if (key === "speciesTable" || (key === "species" && view.kind === "table")) return { type: "speciesTable", stats: data };
  const index = METRIC_LABEL[metric].short;
  switch (key) {
    case "species":
      return { type: "svg", svg: speciesChartSvg(data, undefined, metric) };
    case "monthly": {
      if (view.kind === "bar") return { type: "svg", svg: monthlyChartSvg(data) };
      if (view.kind === "line") return { type: "svg", svg: monthlyLineSvg(data) };
      const effortOf = new Map(data.trend?.months.map((m, i) => [m, data.trend!.cameraDays[i]!]));
      return {
        type: "table",
        head: ["月份", "獨立偵測", "台日", index],
        rows: data.monthly.map((m) => {
          const days = effortOf.get(m.month);
          return [m.month.replace("-", "/"), m.detections, days === undefined ? null : Math.round(days * 10) / 10, days === undefined || days < 1 ? null : abundance(metric, m.detections, days)];
        }),
      };
    }
    case "deployments":
      if (view.kind === "bar") return { type: "svg", svg: deploymentChartSvg(data, metric) };
      return {
        type: "table",
        head: ["相機點位", index, "獨立偵測", "物種數", "台日"],
        rows: data.deployments.map((d) => [siteName(d), abundance(metric, d.detections, d.cameraDays), d.detections, d.speciesCount, d.cameraDays]),
      };
    case "trend": {
      const picked = view.species?.length ?? 0;
      return { type: "svg", svg: trendChartSvg(data, metric), ...(picked > TREND_LINES ? { note: `折線最多 ${TREND_LINES} 種：畫出偵測最多的 ${TREND_LINES} 種。` } : {}) };
    }
    case "hourly": {
      if (view.axis === "hour" || !stats.cube) return { type: "svg", svg: hourlyChartSvg(data, view.species === null ? 8 : Number.POSITIVE_INFINITY) };
      const cube = stats.cube;
      const shown = new Set(view.species ?? defaultSpecies(stats, "hourly"));
      const rows = data.species.filter((s) => shown.has((s as SpeciesStat & { index: number }).index)) as Array<SpeciesStat & { index: number }>;
      const byMonth = view.axis === "month";
      const columns = byMonth ? data.monthly.map((m) => m.month.replace("-", "/")) : data.deployments.map(siteName);
      const columnOf = byMonth
        ? (r: readonly number[]) => data.monthly.findIndex((m) => m.month === cube.months[r[2]!])
        : (r: readonly number[]) => (view.site === null ? r[1]! : 0);
      const values = rows.map((s) => {
        const out = new Array<number>(columns.length).fill(0);
        for (const r of cube.rows) if (r[0] === s.index && (view.site === null || r[1] === view.site)) out[columnOf(r)]! += r[4];
        return out;
      });
      return { type: "svg", svg: gridHeatSvg(data, rows, columns, values, byMonth ? "月份（年/月）" : "相機點位") };
    }
    default:
      return { type: "empty", message: "這張圖沒有可調整的項目。" };
  }
}
