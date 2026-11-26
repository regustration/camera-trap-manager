import { describe, expect, it } from "vitest";
import { ACTIVITY_DAYS, activityStart, countByDay, dayKey, isValidTimeZone, mergeDayCounts, weeklyTotals } from "../src/dashboard.ts";

const D = (iso: string) => new Date(iso);

describe("dayKey", () => {
  it("uses the day of the given timezone, not UTC", () => {
    const at = D("2026-07-02T20:30:00Z");
    expect(dayKey(at, "UTC")).toBe("2026-07-02");
    expect(dayKey(at, "Asia/Taipei")).toBe("2026-07-03"); // 04:30 next morning
    expect(dayKey(at, "America/New_York")).toBe("2026-07-02");
  });
  it("knows which timezone names are real", () => {
    expect(isValidTimeZone("Asia/Taipei")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });
});

describe("countByDay / mergeDayCounts", () => {
  it("counts per day and leaves empty days out", () => {
    const m = countByDay([D("2026-07-02T01:00:00Z"), D("2026-07-02T05:00:00Z"), D("2026-07-04T01:00:00Z")], "UTC");
    expect(m).toEqual({ "2026-07-02": 2, "2026-07-04": 1 });
  });
  it("adds maps without touching the inputs", () => {
    const a = { "2026-07-02": 1 };
    const b = { "2026-07-02": 2, "2026-07-03": 1 };
    expect(mergeDayCounts(a, b)).toEqual({ "2026-07-02": 3, "2026-07-03": 1 });
    expect(a).toEqual({ "2026-07-02": 1 });
  });
});

describe("weeklyTotals", () => {
  it("sums 7-day buckets ending on the end day, oldest first", () => {
    const counts = { "2026-07-14": 5, "2026-07-08": 1, "2026-07-07": 4, "2026-07-01": 2 };
    // week ends: 07-14 (07-08..07-14) = 6 ; 07-07 (07-01..07-07) = 6
    expect(weeklyTotals(counts, "2026-07-14", 2)).toEqual([6, 6]);
    expect(weeklyTotals(counts, "2026-07-14", 3)).toEqual([0, 6, 6]);
  });
});

describe("activity window", () => {
  it("is 53 whole weeks", () => {
    expect(ACTIVITY_DAYS).toBe(53 * 7);
    expect(activityStart("2026-11-26")).toBe("2025-11-21");
  });
});
