import { describe, expect, it } from "vitest";
import { hourLabel, monthLabel, niceScale, tickText } from "@/lib/analysis/charts";

describe("niceScale", () => {
  it("rounds the top up to a clean number and spaces the ticks evenly", () => {
    expect(niceScale(81)).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale(4)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    expect(niceScale(7).max).toBeGreaterThanOrEqual(7);
    expect(niceScale(1000).ticks.at(-1)).toBe(1000);
  });
  it("never lets a bar exceed the axis", () => {
    for (const m of [1, 2, 3, 9, 11, 37, 99, 101, 640, 12345]) expect(niceScale(m).max).toBeGreaterThanOrEqual(m);
  });
  it("copes with an empty chart, zero and junk", () => {
    for (const m of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const s = niceScale(m);
      expect(s.max).toBeGreaterThan(0);
      expect(s.ticks[0]).toBe(0);
    }
  });
  it("counts never get fractional ticks", () => {
    expect(niceScale(1).ticks).toEqual([0, 1]);
    expect(niceScale(2).ticks).toEqual([0, 1, 2]);
    expect(niceScale(3).ticks).toEqual([0, 1, 2, 3]);
    for (const m of [1, 2, 3, 5, 6, 7, 13, 81, 250]) expect(niceScale(m).ticks.every(Number.isInteger)).toBe(true);
  });
  it("can still produce fractional ticks when asked (non-count data)", () => {
    expect(niceScale(1, 4, false).ticks).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe("labels", () => {
  it("formats hours, months and ticks", () => {
    expect(hourLabel(0)).toBe("00");
    expect(hourLabel(13)).toBe("13");
    expect(monthLabel("2026-07")).toBe("2026/07");
    expect(tickText(1500)).toBe("1,500");
    expect(tickText(2.5)).toBe("2.5");
  });
});
