import { describe, expect, it } from "vitest";
import { planCorrection } from "../src/correction.ts";

const items = [
  { id: "bad1", rawWall: new Date("2022-01-22T19:32:02Z") },
  { id: "bad2", rawWall: new Date("2022-01-23T03:10:00Z") },
  { id: "ok", rawWall: new Date("2026-07-22T10:09:00Z") },
];

describe("planCorrection", () => {
  it("anchor: derives the offset and previews only the broken stretch", () => {
    const plan = planCorrection(
      items,
      { method: "ANCHOR", anchorId: "bad1", trueWall: new Date("2026-07-15T08:00:00Z") },
      "Asia/Taipei",
    );
    expect(plan.affected.map((a) => a.id)).toEqual(["bad1", "bad2"]);
    const a = plan.affected[0]!;
    expect(a.beforeUtc.toISOString()).toBe("2022-01-22T11:32:02.000Z");
    expect(a.afterUtc.toISOString()).toBe("2026-07-15T00:00:00.000Z");
  });

  it("shift: applies a plain offset to the given raw range", () => {
    const plan = planCorrection(
      items,
      { method: "SHIFT", offsetSec: 3600, rawFrom: new Date("2026-07-01T00:00:00Z") },
      "Asia/Taipei",
    );
    expect(plan.affected.map((a) => a.id)).toEqual(["ok"]);
    expect(plan.affected[0]!.afterUtc.toISOString()).toBe("2026-07-22T03:09:00.000Z");
  });

  it("rejects unknown anchors and zero offsets", () => {
    expect(() => planCorrection(items, { method: "ANCHOR", anchorId: "nope", trueWall: new Date() }, "UTC")).toThrow();
    expect(() => planCorrection(items, { method: "SHIFT", offsetSec: 0 }, "UTC")).toThrow();
  });
});
