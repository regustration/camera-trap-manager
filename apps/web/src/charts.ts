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

/** "2026-07" -> "2026/07"; months are shown short on an axis. */
export const monthLabel = (m: string) => m.replace("-", "/");

/** Tick text: whole numbers in full, decimals trimmed. */
export const tickText = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(Math.round(n * 100) / 100));
