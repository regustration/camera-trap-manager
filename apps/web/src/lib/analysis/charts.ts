// Small helpers for the hand-drawn SVG charts.

/** A "nice" axis maximum (1, 2, 2.5, 5, 10 x 10^k) at or above `max`, and evenly spaced ticks up to it. */
export function niceScale(max: number, ticks = 4, integer = true): { max: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { max: ticks, ticks: Array.from({ length: ticks + 1 }, (_, i) => i) };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  if (integer) step = Math.max(1, Math.ceil(step)); // counts: an axis of 0.25 detections makes no sense
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 1e6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return { max: top, ticks: out };
}

/** 0 -> "00", 13 -> "13": the hour axis. */
export const hourLabel = (h: number) => String(h).padStart(2, "0");

/** 3 -> "03:00–04:00", 23 -> "23:00–24:00": the hour a heatmap column stands for. */
export const hourRange = (h: number) => `${hourLabel(h)}:00–${hourLabel(h + 1)}:00`;

/** Bars of the 24-hour chart: the label is the hour that starts, the tip names the whole hour ("03:00–04:00"). */
export const hourBars = (hourly: readonly number[]) => hourly.map((value, h) => ({ label: hourLabel(h), tip: hourRange(h), value }));

/** Axis labels every 3 hours on the column EDGES, 00 … 24: "03" is the moment 03:00 starts. */
export const HOUR_EDGE_TICKS = Array.from({ length: 9 }, (_, k) => ({ at: k * 3, text: hourLabel(k * 3) }));

export interface HeatmapCell {
  hour: number;
  count: number;
  /** Share of the species' own maximum (0..1): the colour depth. */
  t: number;
  /** Share of the species' own total (0..1): what the tooltip says. */
  share: number;
}
export interface HeatmapRow {
  key: string;
  name: string;
  alien: boolean;
  total: number;
  cells: HeatmapCell[];
}

/**
 * Rows of the hour-of-day heatmap: species that were seen at all, scaled per species. Native animals come first, the
 * alien species (cat, dog, white-rumped shama ...) as a separate group after them; each group is most detected first.
 */
export function heatmapRows(
  species: ReadonlyArray<{ speciesId: string | null; name: string; alien?: boolean; hourly: number[] }>,
  limit = 8,
): HeatmapRow[] {
  const seen = species.filter((s) => s.hourly.length === 24 && s.hourly.some((v) => v > 0));
  const native = seen.filter((s) => s.alien !== true);
  const alien = seen.filter((s) => s.alien === true);
  return [...native, ...alien]
    .slice(0, limit)
    .map((s) => {
      const max = Math.max(...s.hourly);
      const total = s.hourly.reduce((a, b) => a + b, 0);
      return {
        key: s.speciesId ?? "__none__",
        name: s.name,
        alien: s.alien === true,
        total,
        cells: s.hourly.map((count, hour) => ({ hour, count, t: count / max, share: count / total })),
      };
    });
}

/** "2026-07" -> "2026/07"; months are shown short on an axis. */
export const monthLabel = (m: string) => m.replace("-", "/");

/** Tick text: whole numbers in full, decimals trimmed. */
export const tickText = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(Math.round(n * 100) / 100));
