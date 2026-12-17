import { describe, expect, it } from "vitest";
import { HOUR_EDGE_TICKS, heatmapRows, hourBars, hourLabel, hourRange, monthLabel, niceScale, tickText } from "@/lib/analysis/charts";

describe("hour bar chart", () => {
  it("labels each bar with the hour it starts and names the whole hour in the tip", () => {
    const bars = hourBars(Array.from({ length: 24 }, (_, i) => i));
    expect(bars).toHaveLength(24);
    expect(bars[3]).toEqual({ label: "03", tip: "03:00–04:00", value: 3 });
    expect(bars[23]!.tip).toBe("23:00–24:00");
  });
  it("puts an axis label every 3 hours on the column edges, closing with 24", () => {
    expect(HOUR_EDGE_TICKS.map((t) => t.text)).toEqual(["00", "03", "06", "09", "12", "15", "18", "21", "24"]);
    expect(HOUR_EDGE_TICKS.map((t) => t.at)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24]);
  });
});

describe("hour heatmap", () => {
  const h = (n: Record<number, number>) => Array.from({ length: 24 }, (_, i) => n[i] ?? 0);
  it("names the hour a column stands for as a range", () => {
    expect(hourRange(0)).toBe("00:00–01:00");
    expect(hourRange(3)).toBe("03:00–04:00");
    expect(hourRange(23)).toBe("23:00–24:00");
  });
  it("scales colour per species and gives each cell its share of that species", () => {
    const rows = heatmapRows([
      { speciesId: "a", name: "山羌", hourly: h({ 3: 8, 4: 2 }) },
      { speciesId: null, name: "（未指定物種）", hourly: h({ 23: 1 }) },
    ]);
    expect(rows.map((r) => [r.name, r.total])).toEqual([["山羌", 10], ["（未指定物種）", 1]]);
    const c = rows[0]!.cells;
    expect(c).toHaveLength(24);
    expect(c[3]).toEqual({ hour: 3, count: 8, t: 1, share: 0.8 });
    expect(c[4]!.t).toBe(0.25);
    expect(c[0]).toMatchObject({ count: 0, t: 0, share: 0 });
    expect(rows[1]!.cells[23]!.t).toBe(1); // a rare species still reaches full colour
    expect(rows[1]!.key).toBe("__none__");
  });
  it("puts the alien species after the native animals", () => {
    const rows = heatmapRows([
      { speciesId: "cat", name: "貓", alien: true, hourly: h({ 20: 9 }) },
      { speciesId: "deer", name: "山羌", hourly: h({ 3: 2 }) },
    ]);
    expect(rows.map((r) => [r.name, r.alien])).toEqual([["山羌", false], ["貓", true]]);
  });
  it("skips species never seen or with a broken series, and honours the limit", () => {
    const sp = (name: string, hourly: number[]) => ({ speciesId: name, name, hourly });
    const rows = heatmapRows([sp("none", h({})), sp("short", [1, 2]), sp("x", h({ 1: 1 })), sp("y", h({ 2: 1 })), sp("z", h({ 3: 1 }))], 2);
    expect(rows.map((r) => r.name)).toEqual(["x", "y"]);
  });
});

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
