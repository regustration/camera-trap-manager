// Layout of the activity calendar (GitHub-style: a column per week, a row per weekday, Sunday on top).
// Pure, so the grid and the "how long ago" wording can be tested without a browser.

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface CalendarCell {
  day: string;
  count: number;
}
export interface Calendar {
  /** weeks[col][row]; null = before the first day (the first column starts mid-week). */
  weeks: Array<Array<CalendarCell | null>>;
  months: Array<{ col: number; label: string }>;
  total: number;
  activeDays: number;
  max: number;
}

/** `days` days ending on `endDay`, laid out in week columns. */
export function buildCalendar(counts: Record<string, number>, endDay: string, days = 371): Calendar {
  const start = addDays(endDay, -(days - 1));
  const pad = new Date(`${start}T00:00:00Z`).getUTCDay();
  const cols = Math.ceil((pad + days) / 7);
  const weeks: Calendar["weeks"] = Array.from({ length: cols }, () => Array<CalendarCell | null>(7).fill(null));
  let total = 0;
  let activeDays = 0;
  let max = 0;
  for (let i = 0; i < days; i++) {
    const day = addDays(start, i);
    const count = counts[day] ?? 0;
    weeks[Math.floor((pad + i) / 7)]![(pad + i) % 7] = { day, count };
    total += count;
    if (count > 0) activeDays++;
    max = Math.max(max, count);
  }
  // A month label above the first column where the month changes, kept apart so they never overlap.
  const months: Calendar["months"] = [];
  let lastMonth = "";
  let lastCol = -10;
  weeks.forEach((col, i) => {
    const first = col.find((c) => c !== null);
    if (!first) return;
    const month = first.day.slice(0, 7);
    if (month !== lastMonth && i - lastCol >= 3) {
      months.push({ col: i, label: `${Number(first.day.slice(5, 7))}月` });
      lastCol = i;
    }
    lastMonth = month;
  });
  return { weeks, months, total, activeDays, max };
}

/** 0 = nothing; 1–4 = how busy relative to the busiest day. */
export function level(count: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4))) as 1 | 2 | 3 | 4;
}

/** "3 天前", "剛剛", "從未". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "從未";
  const sec = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (sec < 60) return "剛剛";
  if (sec < 3600) return `${Math.floor(sec / 60)} 分鐘前`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)} 小時前`;
  const d = Math.floor(sec / 86_400);
  if (d < 31) return `${d} 天前`;
  if (d < 365) return `${Math.floor(d / 30)} 個月前`;
  return `${Math.floor(d / 365)} 年前`;
}

/** Share of events already tagged, 0–100 (an empty project counts as done). */
export const progressPct = (events: number, untagged: number) => (events <= 0 ? 100 : Math.round(((events - untagged) / events) * 100));
