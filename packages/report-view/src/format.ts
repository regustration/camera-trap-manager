// Display formatting for the report page. Times show in Taiwan time: the payload does not carry the cameras' time zones.
const DAY = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY_TIME = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export const formatDay = (iso: string): string => DAY.format(new Date(iso));
export const formatDayTime = (iso: string): string => DAY_TIME.format(new Date(iso));

export function formatSize(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** "2026 年 7 月", in Taiwan time. */
const MONTH = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "numeric" });
export const formatMonth = (at: Date | string): string => {
  const parts = MONTH.formatToParts(new Date(at));
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${get("year")} 年 ${get("month")} 月`;
};

/** "2026-07-01" → "2026/07/01". */
export const slashDay = (d: string): string => d.replace(/-/g, "/");
