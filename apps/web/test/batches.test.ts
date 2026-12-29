import { describe, expect, it } from "vitest";
import type { Curation, EventRow, ProjectBatch } from "@/api";
import { ALL_BATCHES, batchesOf, defaultBatchId, lockedBatchIds, progressOf, rangeLabel, resolveReviewTarget, retrievalGroups, validBatchId } from "@/lib/batches";
import { nextUntaggedInBatch, prevUntaggedInBatch } from "@/lib/tagging/tagging";

const b = (id: string, deploymentId: string, retrievedOn: string | null, curation: Curation = "IN_PROGRESS", camera = "cam"): ProjectBatch => ({
  id,
  name: `n-${id}`,
  startedOn: null,
  retrievedOn,
  curation,
  completedAt: null,
  archivedAt: null,
  status: "DONE",
  deploymentId,
  timezone: "Asia/Taipei",
  locationName: null,
  cameraId: camera,
  cameraName: camera,
  mediaCount: 1,
  firstAt: null,
  lastAt: null,
  eventCount: 0,
  untaggedEventCount: 0,
  suspectCount: 0,
});

describe("default batch", () => {
  const all = [b("b2", "d1", "2026-07-01"), b("b1", "d1", "2026-05-01"), b("x", "d2", "2026-01-01")];
  it("lists a deployment's batches oldest first", () => {
    expect(batchesOf(all, "d1").map((x) => x.id)).toEqual(["b1", "b2"]);
  });
  it("opens the oldest batch still in progress", () => {
    expect(defaultBatchId(all, "d1")).toBe("b1");
    const done = [b("b1", "d1", "2026-05-01", "ARCHIVED"), b("b2", "d1", "2026-07-01"), b("b3", "d1", "2026-09-01", "COMPLETED")];
    expect(defaultBatchId(done, "d1")).toBe("b2");
  });
  it("shows all batches when none is in progress, or the deployment has none", () => {
    expect(defaultBatchId([b("b1", "d1", "2026-05-01", "ARCHIVED")], "d1")).toBe(ALL_BATCHES);
    expect(defaultBatchId(all, "nope")).toBe(ALL_BATCHES);
  });
  it("keeps a valid choice, drops one that belongs to another deployment", () => {
    expect(validBatchId(all, "d1", "b2")).toBe("b2");
    expect(validBatchId(all, "d1", ALL_BATCHES)).toBe(ALL_BATCHES);
    expect(validBatchId(all, "d1", "x")).toBe("b1");
  });
});

describe("retrieval groups", () => {
  const all = [
    b("a1", "d1", "2026-07-01", "ARCHIVED", "cam-a"),
    b("b1", "d2", "2026-07-01", "IN_PROGRESS", "cam-b"),
    b("a2", "d1", "2026-09-30", "COMPLETED", "cam-a"),
    b("n", "d1", null, "IN_PROGRESS", "cam-a"),
  ];
  it("groups cards collected on the same day, newest trip first, undated last", () => {
    expect(retrievalGroups(all).map((g) => g.retrievedOn)).toEqual(["2026-09-30", "2026-07-01", null]);
  });
  it("counts the cameras of a trip and the cards finished", () => {
    const g = retrievalGroups(all).find((x) => x.retrievedOn === "2026-07-01")!;
    expect(g.cameras).toBe(2);
    expect(g.done).toBe(1); // archived counts, in progress does not
    expect(g.batches.map((x) => x.cameraName)).toEqual(["cam-a", "cam-b"]);
  });
  it("tells which batches are locked", () => {
    expect([...lockedBatchIds(all)]).toEqual(["a1"]);
  });
});

describe("progress", () => {
  const ev = (tagged: boolean) => ({ observations: tagged ? [{ type: "blank" }] : [{ type: "unclassified" }] }) as unknown as EventRow;
  it("counts what is tagged; unclassified is still to do", () => {
    expect(progressOf([ev(true), ev(false), ev(true)])).toEqual({ tagged: 2, total: 3, untagged: 1 });
    expect(progressOf([])).toEqual({ tagged: 0, total: 0, untagged: 0 });
  });
});

describe("range label", () => {
  it("uses the deployment's own timezone", () => {
    expect(rangeLabel({ firstAt: "2026-04-30T17:00:00Z", lastAt: "2026-06-30T10:00:00Z", timezone: "Asia/Taipei" })).toBe("5/1–6/30");
    expect(rangeLabel({ firstAt: "2026-04-30T17:00:00Z", lastAt: "2026-05-01T01:00:00Z", timezone: "Asia/Taipei" })).toBe("5/1");
    expect(rangeLabel({ firstAt: null, lastAt: null, timezone: "UTC" })).toBe("");
  });
});

describe("next untagged stays inside the batch", () => {
  const e = (id: string, batchId: string | null, tagged: boolean) =>
    ({ id, batchId, observations: tagged ? [{ type: "blank" }] : [] }) as unknown as EventRow;
  const list = [e("a1", "A", true), e("a2", "A", false), e("b1", "B", false)];
  it("does not walk into the next batch", () => {
    expect(nextUntaggedInBatch(list, "a2")).toBeNull(); // b1 is untagged but belongs to B
    expect(nextUntaggedInBatch(list, "a1")?.id).toBe("a2");
  });
  it("goes backwards too, staying in the batch and wrapping around", () => {
    expect(prevUntaggedInBatch(list, "a1")?.id).toBe("a2");
    expect(prevUntaggedInBatch(list, "a2")).toBeNull();
  });
  it("looks at everything when nothing is open", () => {
    expect(nextUntaggedInBatch(list, null)?.id).toBe("a2");
  });
});

describe("resolveReviewTarget (inbox → suspect files)", () => {
  const list = [
    { id: "b1", deploymentId: "d1" },
    { id: "b2", deploymentId: "d1" },
    { id: "b3", deploymentId: "d2" },
  ];
  it("accepts a batch of the named deployment, same or other deployment of the project", () => {
    expect(resolveReviewTarget(list, ["d1", "d2"], "d1", "b2")).toEqual({ ok: true, deploymentId: "d1", batchId: "b2" });
    expect(resolveReviewTarget(list, ["d1", "d2"], "d2", "b3")).toEqual({ ok: true, deploymentId: "d2", batchId: "b3" });
  });
  it("refuses a missing batch instead of falling back to another one", () => {
    const r = resolveReviewTarget(list, ["d1", "d2"], "d1", "gone");
    expect(r.ok).toBe(false);
  });
  it("refuses a batch that moved to another deployment, and a deployment outside the project", () => {
    expect(resolveReviewTarget(list, ["d1", "d2"], "d1", "b3").ok).toBe(false);
    expect(resolveReviewTarget(list, ["d1"], "d2", "b3").ok).toBe(false);
  });
});
