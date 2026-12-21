// Calendar-day helpers. A date here is a plain `YYYY-MM-DD` string: it is never turned into a
// local-midnight Date and back, so a time zone or DST change cannot move the day.

/** `YYYY-MM-DD` for real calendar dates (leap days included); null for anything missing or impossible. */
export function isoDate(year: string, month: string, day: string): string | null {
  if (!/^[1-9]\d{3}$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) return null;
  const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const date = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

/** Add calendar months; a day past the end of the target month becomes that month's last day. */
export function afterMonths(day: string, months: number): string {
  const date = new Date(day + "T00:00:00Z");
  const limit = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0));
  limit.setUTCDate(Math.min(date.getUTCDate(), limit.getUTCDate()));
  return limit.toISOString().slice(0, 10);
}

export type DateFieldState = "empty" | "partial" | "invalid" | "valid";

/** What the three segments hold: nothing, still being typed, a full but impossible date, or a real date. */
export function dateFieldState(parts: readonly string[]): DateFieldState {
  const [year = "", month = "", day = ""] = parts;
  if (!year && !month && !day) return "empty";
  if (isoDate(year, month, day)) return "valid";
  return /^[1-9]\d{3}$/.test(year) && month && day ? "invalid" : "partial";
}

export const DATE_STATE_MESSAGE: Record<DateFieldState, string> = {
  empty: "",
  partial: "請填完年、月、日",
  invalid: "這個日期不存在",
  valid: "",
};
