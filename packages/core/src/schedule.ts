import { dayKey } from "./dashboard.ts";

// Collection schedule rules shared by the API and the web app. A day is a plain "YYYY-MM-DD" string; it is never
// turned into a local-midnight Date and back, so a time zone or DST change cannot move it.

/** A day that exists on the calendar ("2026-02-31" does not). */
export function isCalendarDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(day);
}

/** Add calendar months; a day past the end of the target month becomes that month's last day (1/31 + 1 month = 2/28). */
export function addMonthsClamped(day: string, months: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));
  last.setUTCDate(Math.min(d.getUTCDate(), last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The calendar day it is right now in an IANA zone. */
export const todayIn = (timeZone: string, now: Date = new Date()): string => dayKey(now, timeZone);

/** The suggested next collection day: the day the card was actually collected plus the cycle. */
export const suggestNext = (collectedOn: string, months: number) => addMonthsClamped(collectedOn, months);

export type DueState = "overdue" | "today" | "upcoming" | "later" | "unscheduled";

/** Where a deployment's next collection day stands, judged on its own local "today". */
export function dueState(next: string | null, today: string, leadDays: number): DueState {
  if (!next) return "unscheduled";
  const d = daysBetween(today, next);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  return d <= leadDays ? "upcoming" : "later";
}
