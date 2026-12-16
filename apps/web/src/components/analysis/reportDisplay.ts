import type { ReportStatus, ReportSummary } from "@/api";

export const statusLabels: Record<ReportStatus, string> = {
  DRAFT: "草稿", PUBLISHING: "發佈中", PUBLISHED: "已發佈", FAILED: "發佈失敗",
};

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
export const canDelete = (r: ReportSummary, admin: boolean) =>
  r.status === "DRAFT" || (admin && (r.status === "FAILED" || r.status === "PUBLISHED"));
