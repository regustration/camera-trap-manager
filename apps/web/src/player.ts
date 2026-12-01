// Pure helpers for the inline player in the tagging panel.

export const RATES = [0.25, 0.5, 1, 1.5, 2, 3] as const;

/** The next faster (+1) or slower (-1) preset; stays at the ends. An unknown rate snaps to the nearest preset first. */
export function stepRate(rate: number, direction: -1 | 1): number {
  let nearest = 0;
  RATES.forEach((r, i) => {
    if (Math.abs(r - rate) < Math.abs(RATES[nearest]! - rate)) nearest = i;
  });
  return RATES[Math.min(RATES.length - 1, Math.max(0, nearest + direction))]!;
}

export type SourceKind = "image" | "proxy" | "original";

/** Photos are images; videos play the small 720p copy when it exists (unless the original was asked for). */
export function chooseSource(m: { type: "VIDEO" | "PHOTO"; hasProxy: boolean }, wantOriginal: boolean): SourceKind {
  if (m.type === "PHOTO") return "image";
  return m.hasProxy && !wantOriginal ? "proxy" : "original";
}

/** The clip after `index`, wrapping to the first: an event keeps cycling until the person decides. */
export const nextClip = (index: number, count: number): number => (count <= 0 ? 0 : (index + 1) % count);

/** The clip before `index`, wrapping to the last. */
export const prevClip = (index: number, count: number): number => (count <= 0 ? 0 : (index - 1 + count) % count);

/** One frame back/forward in seconds; falls back to 25 fps when the rate is unknown. */
export const frameSeconds = (fps?: number | null): number => 1 / (fps && fps > 0 ? fps : 25);

/** "第 2 / 3 支" style label. */
export const clipLabel = (index: number, count: number): string => `第 ${index + 1} / ${count} 支`;

/** "0:07", "1:05" or "1:02:03": the clock shown by the player (rounded down, like a video player). */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** File name for a saved frame: the clip name plus the moment, e.g. "IMG_0001_00m12s340.png". */
export function snapshotName(filename: string, seconds: number): string {
  const base = filename.replace(/\.[^./\\]+$/, "").replace(/[\\/:*?"<>|]+/g, "_") || "snapshot";
  const total = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const mm = String(Math.floor(total / 60000)).padStart(2, "0");
  const ss = String(Math.floor((total % 60000) / 1000)).padStart(2, "0");
  const ms = String(total % 1000).padStart(3, "0");
  return `${base}_${mm}m${ss}s${ms}.png`;
}
