import { describe, expect, it } from "vitest";
import { afterMonths, batches, filterBatches, newInspection, validateVisit, visitDate } from "../src/p7/model";

describe("P7 field preview", () => {
  it("accepts separate date fields and rejects missing or impossible calendar dates", () => {
    expect(visitDate("2026", "12", "3")).toBe("2026-12-03");
    expect(visitDate("2024", "02", "29")).toBe("2024-02-29");
    expect(visitDate("2026", "2", "29")).toBeNull();
    expect(visitDate("2026", "13", "1")).toBeNull();
    expect(visitDate("2026", "", "3")).toBeNull();
    expect(visitDate("202", "12", "3")).toBeNull();
  });
  it("suggests a date from the actual visit and clamps short months", () => {
    expect(afterMonths("2026-05-10", 2)).toBe("2026-07-10");
    expect(afterMonths("2023-12-31", 2)).toBe("2024-02-29");
    expect(afterMonths("2026-01-31", 1)).toBe("2026-02-28");
  });
  it("requires a future date only for an ongoing visit", () => {
    const v = newInspection();
    expect(validateVisit(v)).toBe("");
    v.next = v.day;
    expect(validateVisit(v)).toBeTruthy();
    v.result = "未到達";
    expect(validateVisit(v)).toBe("");
    v.day = null;
    expect(validateVisit(v)).toBeTruthy();
  });
  it("includes partially marked batches, and searches per site and SD card", () => {
    expect(filterBatches(batches, "a01 溪谷", true).map(b => b.pending)).toEqual([12]);
    expect(filterBatches(batches, "A02", true)[0]?.pending).toBe(35);
    expect(filterBatches(batches, "A01 202601", true)).toHaveLength(0);
    expect(filterBatches(batches, "A01 202601", false)[0]?.archived).toBe(true);
  });
});
