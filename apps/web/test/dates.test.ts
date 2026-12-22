import { describe, expect, it } from "vitest";
import { afterMonths, dateFieldState, isoDate } from "../src/lib/dates";

describe("calendar day helpers", () => {
  it("accepts real dates and rejects impossible ones", () => {
    expect(isoDate("2026", "12", "3")).toBe("2026-12-03");
    expect(isoDate("2024", "02", "29")).toBe("2024-02-29");
    expect(isoDate("2026", "2", "29")).toBeNull();
    expect(isoDate("2026", "2", "31")).toBeNull();
    expect(isoDate("2026", "13", "1")).toBeNull();
    expect(isoDate("2026", "", "3")).toBeNull();
    expect(isoDate("202", "12", "3")).toBeNull();
    expect(isoDate("1900", "2", "29")).toBeNull();
    expect(isoDate("2000", "2", "29")).toBe("2000-02-29");
  });
  it("adds calendar months, clamping to month end and crossing years", () => {
    expect(afterMonths("2026-05-10", 2)).toBe("2026-07-10");
    expect(afterMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(afterMonths("2023-12-31", 2)).toBe("2024-02-29");
    expect(afterMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(afterMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(afterMonths("2026-03-31", 1)).toBe("2026-04-30");
  });
  it("tells empty, unfinished, impossible and valid segments apart", () => {
    expect(dateFieldState(["", "", ""])).toBe("empty");
    expect(dateFieldState(["2026", "", ""])).toBe("partial");
    expect(dateFieldState(["202", "5", "1"])).toBe("partial");
    expect(dateFieldState(["2026", "2", ""])).toBe("partial");
    expect(dateFieldState(["2026", "2", "31"])).toBe("invalid");
    expect(dateFieldState(["2026", "2", "29"])).toBe("invalid");
    expect(dateFieldState(["2024", "2", "29"])).toBe("valid");
  });
});
