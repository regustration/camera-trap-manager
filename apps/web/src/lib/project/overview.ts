// What the overview cards say about collection dates. Pure, so it can be tested without a browser.
import type { OverviewProject, OverviewStation } from "@/api";

export type Level = "danger" | "warn" | "none";

const DAY_MS = 86_400_000;
export const daysFrom = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** "YYYY-MM-DD" as "mm/dd", or "yyyy/mm/dd" when it is not this year. */
export const fmtDay = (day: string | null, today: string) =>
  day ? (day.slice(0, 4) === today.slice(0, 4) ? day.slice(5) : day).replaceAll("-", "/") : "—";

export const stationName = (s: OverviewStation) => s.cameraName + (s.locationName ? ` · ${s.locationName}` : "");

export const levelOf = (s: OverviewStation): Level =>
  s.state === "overdue" ? "danger" : s.state === "today" || s.state === "upcoming" ? "warn" : "none";

export function dueText(s: OverviewStation) {
  if (s.state === "stopped") return "已停止";
  if (!s.nextRetrievalOn) return "未排程";
  const n = daysFrom(s.today, s.nextRetrievalOn);
  return n < 0 ? `逾期 ${-n} 天` : n === 0 ? "今天回收" : `剩 ${n} 天`;
}

const ORDER: Record<OverviewStation["state"], number> = { overdue: 0, today: 1, upcoming: 2, later: 3, unscheduled: 4, stopped: 5 };
/** Most urgent first, then by date. */
export const byUrgency = (list: OverviewStation[]) =>
  [...list].sort(
    (a, b) => ORDER[a.state] - ORDER[b.state] || (a.nextRetrievalOn ?? "9999").localeCompare(b.nextRetrievalOn ?? "9999"),
  );

export function alertsOf(p: OverviewProject) {
  const overdue = p.stations.filter((s) => levelOf(s) === "danger").length;
  const soon = p.stations.filter((s) => levelOf(s) === "warn").length;
  const level: Level = overdue ? "danger" : soon ? "warn" : "none";
  const parts = [overdue ? `${overdue} 處逾期未回收` : "", soon ? `${soon} 處 ${p.leadDays} 天內到期` : ""].filter(Boolean);
  return { overdue, soon, level, text: parts.join("・") };
}

/** Overdue projects first, then those due soon, then by how much is waiting to be tagged. */
export function sortProjects(list: OverviewProject[]) {
  const rank = (p: OverviewProject) => ({ danger: 0, warn: 1, none: 2 })[alertsOf(p).level];
  return [...list].sort((a, b) => rank(a) - rank(b) || b.untaggedEventCount - a.untaggedEventCount);
}
