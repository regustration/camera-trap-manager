// Day buckets for the dashboard's activity calendar (GitHub-style). Pure: no database, no clock of its own.

/** Is this a timezone name the runtime knows? */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day ("YYYY-MM-DD") an instant falls on in `tz`. */
export function dayKey(at: Date, tz: string): string {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(tz, f);
  }
  return f.format(at); // en-CA is ISO ordered: 2026-07-02
}

/** How many of `dates` fall on each calendar day of `tz`. Days with nothing are left out. */
export function countByDay(dates: Iterable<Date>, tz: string, into: Record<string, number> = {}): Record<string, number> {
  for (const d of dates) {
    const k = dayKey(d, tz);
    into[k] = (into[k] ?? 0) + 1;
  }
  return into;
}

/** Add one day-count map into another. */
export function mergeDayCounts(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Totals for the last `weeks` weeks (oldest first), the last one ending on `endDay`.
 * Each bucket is 7 days; a sparkline for a project card.
 */
export function weeklyTotals(counts: Record<string, number>, endDay: string, weeks: number): number[] {
  const out: number[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    let sum = 0;
    for (let d = 0; d < 7; d++) sum += counts[addDays(endDay, -(w * 7 + d))] ?? 0;
    out.push(sum);
  }
  return out;
}

/** Days in the activity calendar: just over a year, so the grid is always full weeks wide. */
export const ACTIVITY_DAYS = 371;

/** First day of the calendar window that ends on `endDay`. */
export const activityStart = (endDay: string) => addDays(endDay, -(ACTIVITY_DAYS - 1));
