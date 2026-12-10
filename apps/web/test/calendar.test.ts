import { describe, expect, it } from "vitest";
import { addDays, ago, buildCalendar, level, progressPct } from "@/lib/project/calendar";

describe("buildCalendar", () => {
  it("lays days out in week columns, Sunday first, padding the first column", () => {
    // 2026-07-02 is a Thursday; 10 days -> 07-02..07-11 (Thu..Sat of the next week)
    const cal = buildCalendar({ "2026-07-02": 3, "2026-07-11": 1 }, "2026-07-11", 10);
    expect(cal.weeks).toHaveLength(2);
    expect(cal.weeks[0]!.slice(0, 4)).toEqual([null, null, null, null]); // Sun..Wed before the start
    expect(cal.weeks[0]![4]).toEqual({ day: "2026-07-02", count: 3 });
    expect(cal.weeks[1]![6]).toEqual({ day: "2026-07-11", count: 1 });
    expect(cal.total).toBe(4);
    expect(cal.activeDays).toBe(2);
    expect(cal.max).toBe(3);
  });
  it("covers a whole year in 53 or 54 columns and never repeats a day", () => {
    const cal = buildCalendar({}, "2026-11-26");
    const days = cal.weeks.flat().filter((c) => c !== null).map((c) => c!.day);
    expect(days).toHaveLength(371);
    expect(new Set(days).size).toBe(371);
    expect(days.at(-1)).toBe("2026-11-26");
    expect([53, 54]).toContain(cal.weeks.length);
  });
  it("puts month labels apart from each other", () => {
    const cal = buildCalendar({}, "2026-11-26");
    expect(cal.months.length).toBeGreaterThan(8);
    for (let i = 1; i < cal.months.length; i++) expect(cal.months[i]!.col - cal.months[i - 1]!.col).toBeGreaterThanOrEqual(3);
  });
});

describe("level", () => {
  it("scales to the busiest day", () => {
    expect(level(0, 10)).toBe(0);
    expect(level(1, 10)).toBe(1);
    expect(level(5, 10)).toBe(2);
    expect(level(10, 10)).toBe(4);
    expect(level(3, 0)).toBe(0);
  });
});

describe("ago / progressPct / addDays", () => {
  const now = Date.parse("2026-11-26T12:00:00Z");
  it("words", () => {
    expect(ago(null, now)).toBe("從未");
    expect(ago("2026-11-26T11:59:40Z", now)).toBe("剛剛");
    expect(ago("2026-11-26T11:00:00Z", now)).toBe("1 小時前");
    expect(ago("2026-11-23T12:00:00Z", now)).toBe("3 天前");
    expect(ago("2026-08-01T12:00:00Z", now)).toBe("3 個月前");
  });
  it("progress", () => {
    expect(progressPct(0, 0)).toBe(100);
    expect(progressPct(4, 1)).toBe(75);
  });
  it("addDays crosses month ends", () => expect(addDays("2026-02-28", 1)).toBe("2026-03-01"));
});
