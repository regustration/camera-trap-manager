import { describe, expect, it } from "vitest";
import { addMonthsClamped, daysBetween, dueState, isCalendarDay, suggestNext, todayIn } from "./schedule.ts";

describe("schedule", () => {
  it("adds calendar months and clamps to month end", () => {
    expect(addMonthsClamped("2026-05-10", 2)).toBe("2026-07-10");
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonthsClamped("2026-11-30", 3)).toBe("2027-02-28");
    expect(suggestNext("2026-05-10", 2)).toBe("2026-07-10");
  });
  it("knows which days exist", () => {
    expect(isCalendarDay("2024-02-29")).toBe(true);
    expect(isCalendarDay("2026-02-29")).toBe(false);
    expect(isCalendarDay("2026-02-31")).toBe(false);
    expect(isCalendarDay("2026-2-3")).toBe(false);
  });
  it("counts days across month ends and years", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-05-10", "2026-05-01")).toBe(-9);
  });
  it("judges today in the deployment's own zone", () => {
    const instant = new Date("2026-05-09T17:30:00Z"); // already the 10th in Taipei, still the 9th in UTC
    expect(todayIn("Asia/Taipei", instant)).toBe("2026-05-10");
    expect(todayIn("UTC", instant)).toBe("2026-05-09");
    expect(todayIn("America/Los_Angeles", instant)).toBe("2026-05-09");
  });
  it("classifies the due date around the lead time", () => {
    const today = "2026-05-10";
    expect(dueState(null, today, 7)).toBe("unscheduled");
    expect(dueState("2026-05-09", today, 7)).toBe("overdue");
    expect(dueState("2026-05-10", today, 7)).toBe("today");
    expect(dueState("2026-05-17", today, 7)).toBe("upcoming");
    expect(dueState("2026-05-18", today, 7)).toBe("later");
    expect(dueState("2026-05-11", today, 0)).toBe("later");
  });
});
