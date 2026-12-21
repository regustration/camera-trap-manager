export function visitDate(year: string, month: string, day: string): string | null {
  if (!/^[1-9]\d{3}$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) return null;
  const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const date = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

// Date-only arithmetic. Keep the local calendar date even at month ends and across DST.
export function afterMonths(day: string, months: number): string {
  const date = new Date(day + "T00:00:00Z");
  const limit = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0));
  limit.setUTCDate(Math.min(date.getUTCDate(), limit.getUTCDate()));
  return limit.toISOString().slice(0, 10);
}

export const sites = [
  { id: "A01", name: "溪谷步道", camera: "Browning", last: "2026-03-10" },
  { id: "A02", name: "稜線岔路", camera: "Bushnell", last: "2026-03-10" },
  { id: "A03", name: "水鹿池", camera: "Browning", last: "2026-03-12" },
  { id: "A04", name: "杉林入口", camera: "Bushnell", last: "2026-03-12" },
  { id: "B01", name: "北側林道", camera: "Browning", last: "2026-04-01" },
  { id: "B02", name: "溪床下游", camera: "Bushnell", last: "2026-04-01" },
];

const counts = [[12, 86], [35, 35], [7, 64], [0, 23], [4, 51], [0, 40]] as const;
export const batches = sites.flatMap((site, index) => {
  const [pending, total] = counts[index]!;
  const start = site.last.replaceAll("-", "");
  return [
    { site, name: start + "-0510", pending, total, archived: false },
    { site, name: "20260110-" + start.slice(4), pending: 0, total: 90 + index, archived: true },
  ];
});
export type Batch = typeof batches[number];

export function filterBatches(items: Batch[], query: string, pendingOnly: boolean) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return items.filter(({ site, name, pending }) => {
    const text = [site.id, site.name, name, site.camera].join(" ").toLowerCase();
    return (!pendingOnly || pending > 0) && terms.every(t => text.includes(t));
  });
}

export const results = ["已回收", "無資料", "未到達"] as const;
export function newInspection() {
  return {
    day: "2026-05-10" as string | null, result: results[0] as typeof results[number],
    months: 2, next: "2026-07-10" as string | null, status: "持續監測",
    sd: true, battery: false, issues: [] as string[], power: null as number | null,
    offset: null as number | null, notes: "", photos: [] as File[],
  };
}
export type Inspection = ReturnType<typeof newInspection>;

export function validateVisit(v: Inspection) {
  if (!v.day) return "請填寫有效的出勤日期";
  if (v.result !== "未到達" && v.status === "持續監測") {
    if (!v.next) return "請填寫有效的下次回收日";
    if (v.next <= v.day) return "下次回收日必須晚於本次出勤日期";
  }
  return "";
}
