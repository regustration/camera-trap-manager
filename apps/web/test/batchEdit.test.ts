import { describe, expect, it } from "vitest";
import { planBatchEdit } from "../src/lib/batchEdit";

const orig = { name: "20260310-0510", retrievedOn: "2026-05-10" };
const draft = (over: Partial<Parameters<typeof planBatchEdit>[1]> = {}) => ({ name: orig.name, retrievedOn: orig.retrievedOn, dayState: "valid" as const, ...over });

describe("planBatchEdit", () => {
  it("sends nothing when nothing changed, even if the name only differs by spaces", () => {
    expect(planBatchEdit(orig, draft())).toEqual({ kind: "none" });
    expect(planBatchEdit(orig, draft({ name: "  20260310-0510 " }))).toEqual({ kind: "none" });
  });
  it("sends only the changed field", () => {
    expect(planBatchEdit(orig, draft({ name: "春季" }))).toEqual({ kind: "save", body: { name: "春季" } });
    expect(planBatchEdit(orig, draft({ retrievedOn: "2026-05-11" }))).toEqual({ kind: "save", body: { retrievedOn: "2026-05-11" } });
    expect(planBatchEdit(orig, draft({ name: "a", retrievedOn: "2026-06-01" }))).toEqual({ kind: "save", body: { name: "a", retrievedOn: "2026-06-01" } });
  });
  it("sends a changed start day or camera, and refuses a start after the collection day", () => {
    const was = { ...orig, startedOn: "2026-03-10", cameraId: "c1" };
    expect(planBatchEdit(was, draft({ startedOn: "2026-03-10", cameraId: "c1" }))).toEqual({ kind: "none" });
    expect(planBatchEdit(was, draft({ startedOn: "2026-04-01", cameraId: "c2" }))).toEqual({ kind: "save", body: { startedOn: "2026-04-01", cameraId: "c2" } });
    expect(planBatchEdit(was, draft({ startedOn: "2026-06-01" }))).toMatchObject({ kind: "error", field: "startedOn" });
  });
  it("blocks unfinished, impossible and cleared days", () => {
    expect(planBatchEdit(orig, draft({ retrievedOn: null, dayState: "partial" })).kind).toBe("error");
    expect(planBatchEdit(orig, draft({ retrievedOn: null, dayState: "invalid" })).kind).toBe("error");
    expect(planBatchEdit(orig, draft({ retrievedOn: null, dayState: "empty" })).kind).toBe("error");
  });
  it("allows leaving a day that was never set empty, and setting it", () => {
    const none = { name: null, retrievedOn: null };
    expect(planBatchEdit(none, { name: "", retrievedOn: null, dayState: "empty" })).toEqual({ kind: "none" });
    expect(planBatchEdit(none, { name: "", retrievedOn: "2026-02-28", dayState: "valid" })).toEqual({ kind: "save", body: { retrievedOn: "2026-02-28" } });
  });
  it("does not let a name be blanked", () => {
    expect(planBatchEdit(orig, draft({ name: "  " }))).toMatchObject({ kind: "error", field: "name" });
  });
});
