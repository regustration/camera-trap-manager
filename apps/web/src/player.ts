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

/** One frame back/forward in seconds; falls back to 25 fps when the rate is unknown. */
export const frameSeconds = (fps?: number | null): number => 1 / (fps && fps > 0 ? fps : 25);

/** "第 2 / 3 支" style label. */
export const clipLabel = (index: number, count: number): string => `第 ${index + 1} / ${count} 支`;
