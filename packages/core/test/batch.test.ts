import { describe, expect, it } from "vitest";
import { batchName, batchPeriods, batchStartDay, groupEventsByBatch, localDay, uniqueBatchName } from "../src/index.ts";

describe("batch periods", () => {
  it("uses the recorded start, else follows the card before", () => {
    const periods = batchPeriods(
      [
        { id: "c", startedDay: "2026-08-01", retrievedDay: "2026-09-01" },
        { id: "a", startedDay: null, retrievedDay: "2026-05-01" },
        { id: "b", startedDay: null, retrievedDay: "2026-07-01" },
      ],
      "2026-03-01",
    );
    expect(periods.map((p) => [p.id, p.fromDay, p.toDay])).toEqual([
      ["a", "2026-03-01", "2026-05-01"],
      ["b", "2026-05-01", "2026-07-01"],
      ["c", "2026-08-01", "2026-09-01"],
    ]);
  });
});

describe("batch name", () => {
  it("is YYYYMMDD-MMDD: the start in full, the collection day without a year", () => {
    expect(batchName("2026-03-01", "2026-05-01")).toBe("20260301-0501");
  });
  it("stays unambiguous across a new year", () => {
    expect(batchName("2026-11-01", "2027-01-05")).toBe("20261101-0105");
  });
  it("takes the day in the deployment's own timezone", () => {
    // 2026-03-01 17:30 UTC is already the 2nd in Taipei
    expect(localDay(new Date("2026-03-01T17:30:00Z"), "Asia/Taipei")).toBe("2026-03-02");
    expect(localDay(new Date("2026-03-01T17:30:00Z"), "UTC")).toBe("2026-03-01");
  });
});

describe("batch start day", () => {
  const retrievedDay = "2026-07-01";
  it("prefers the previous batch's collection day", () => {
    expect(
      batchStartDay({ previousRetrievedDay: "2026-05-01", deploymentStartDay: "2026-03-01", firstMediaDay: "2026-05-02", retrievedDay }),
    ).toBe("2026-05-01");
  });
  it("then the deployment start, then the first file", () => {
    expect(batchStartDay({ deploymentStartDay: "2026-03-01", firstMediaDay: "2026-03-05", retrievedDay })).toBe("2026-03-01");
    expect(batchStartDay({ firstMediaDay: "2026-03-05", retrievedDay })).toBe("2026-03-05");
    expect(batchStartDay({ retrievedDay })).toBe(retrievedDay);
  });
  it("a start after the collection day cannot be right: use the first file", () => {
    expect(batchStartDay({ deploymentStartDay: "2026-09-01", firstMediaDay: "2026-06-10", retrievedDay })).toBe("2026-06-10");
  });
});

describe("unique batch name", () => {
  it("adds -2, -3 until free", () => {
    expect(uniqueBatchName("a", new Set())).toBe("a");
    expect(uniqueBatchName("a", new Set(["a"]))).toBe("a-2");
    expect(uniqueBatchName("a", new Set(["a", "a-2"]))).toBe("a-3");
  });
});

describe("groupEventsByBatch", () => {
  const m = (id: string, batchId: string | null, sec: number) => ({
    id,
    batchId,
    takenAt: new Date(1_700_000_000_000 + sec * 1000),
    durationSec: 20,
  });
  it("never puts two batches in one event, even 10 seconds apart", () => {
    const g = groupEventsByBatch([m("a", "b1", 0), m("b", "b2", 10), m("c", "b1", 30)]);
    expect(g.map((x) => [x.batchId, x.items.map((i) => i.id)])).toEqual([
      ["b1", ["a", "c"]],
      ["b2", ["b"]],
    ]);
  });
  it("groups inside a batch by the usual gap", () => {
    expect(groupEventsByBatch([m("a", "b1", 0), m("b", "b1", 200)])).toHaveLength(2);
  });
  it("media without a batch share a group of their own", () => {
    const g = groupEventsByBatch([m("a", null, 0), m("b", null, 10), m("c", "b1", 5)]);
    expect(g).toHaveLength(2);
    expect(g.find((x) => x.batchId === null)!.items.map((i) => i.id)).toEqual(["a", "b"]);
  });
});
