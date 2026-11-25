// Calendar days in a deployment's own timezone, shared by the search and statistics routes.
import { wallToUtc } from "@ctm/core";
import { z } from "zod";

/** A real calendar day. JS rolls 02-31 over to March, so check by round trip; and never throw on junk (zod runs every check). */
export function isRealDay(s: string): boolean {
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}

/** "YYYY-MM-DD" that exists on the calendar. */
export const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式不正確").refine(isRealDay, "日期不存在");

/** The start of a calendar day in `tz`, as an instant. */
export const dayStart = (d: string, tz: string) => wallToUtc(new Date(`${d}T00:00:00Z`), tz);

export const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
