import type { ReportSummary } from "@/api";

export function period({ periodFrom, periodTo }: ReportSummary) {
  const from = periodFrom?.replaceAll("-", "/");
  const to = periodTo?.replaceAll("-", "/");
  if (from && to) return `${from} – ${to}`;
  if (from) return `${from} 起`;
  if (to) return `截至 ${to}`;
  return "全部調查期間";
}

const localDate = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
export const day = (iso: string) => localDate.format(new Date(iso));
export const canDelete = (r: ReportSummary, admin: boolean) => !r.published || admin;
