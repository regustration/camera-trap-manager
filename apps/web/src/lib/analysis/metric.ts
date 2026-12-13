// The abundance index shown on the analysis page: RAI (per 100 camera-days) or the Taiwanese OI (per 1000 camera-hours).
export type Metric = "RAI" | "OI";

export const METRIC_TEXT: Record<Metric, { short: string; unit: string; name: string }> = {
  RAI: { short: "RAI", unit: "次/100台日", name: "相對豐度指數" },
  OI: { short: "OI", unit: "次/1000小時", name: "出現指數" },
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The index of `detections` over `cameraDays`; null when there was no effort. */
export function abundance(metric: Metric, detections: number, cameraDays: number): number | null {
  if (!(cameraDays > 0)) return null;
  return round1(metric === "OI" ? (detections / (cameraDays * 24)) * 1000 : (detections / cameraDays) * 100);
}
