import { describe, expect, it } from "vitest";
import type { ProjectBatch } from "../src/api";
import { filterPickerBatches, flatRows, groupPickerBatches, startDay, isPending, pickerEmpty, stepIndex, taggedLine } from "../src/lib/tagging/batchPicker";

const b = (over: Partial<ProjectBatch>): ProjectBatch => ({
  id: "b", name: "20260501-0510", startedOn: null, retrievedOn: "2026-05-10", curation: "IN_PROGRESS", completedAt: null, archivedAt: null, status: "DONE",
  deploymentId: "d1", timezone: "Asia/Taipei", locationName: "溪谷", cameraId: "c1", cameraName: "A01", mediaCount: 10, firstAt: null, lastAt: null,
  eventCount: 10, untaggedEventCount: 4, suspectCount: 0, ...over,
});

describe("batch picker", () => {
  const all = [
    b({ id: "1", name: "20260301-0310", retrievedOn: "2026-03-10", untaggedEventCount: 0 }),
    b({ id: "2", name: "20260311-0510", retrievedOn: "2026-05-10" }),
    b({ id: "3", cameraName: "A02", deploymentId: "d2", locationName: "山脊", curation: "ARCHIVED", untaggedEventCount: 2 }),
  ];
  it("defaults to the batches with something left to tag, archived ones included", () => {
    expect(filterPickerBatches(all, "", true).map((x) => x.id)).toEqual(["2", "3"]);
    expect(isPending(all[2]!)).toBe(true);
    expect(filterPickerBatches(all, "", false)).toHaveLength(3);
  });
  it("searches camera, place, batch name and day together", () => {
    expect(filterPickerBatches(all, "a02 山脊", false).map((x) => x.id)).toEqual(["3"]);
    expect(filterPickerBatches(all, "0311", false).map((x) => x.id)).toEqual(["2"]);
    expect(filterPickerBatches(all, "2026-03", false).map((x) => x.id)).toEqual(["1"]);
    expect(filterPickerBatches(all, "不存在", false)).toEqual([]);
  });
  it("groups by deployment, oldest card first, and keeps one arrow-key order", () => {
    const g = groupPickerBatches(filterPickerBatches(all, "", false));
    expect(g.map((x) => x.cameraName)).toEqual(["A02", "A01"]); // by site name: 山脊, then 溪谷
    expect(g[1]!.batches.map((x) => x.id)).toEqual(["1", "2"]);
    expect(flatRows(g).map((x) => x.id)).toEqual(["3", "1", "2"]);
  });
  it("takes the start day from the record, else from the generated name", () => {
    expect(startDay({ name: "20260301-0310", startedOn: "2026-03-02" })).toBe("2026-03-02");
    expect(startDay({ name: "20260301-0310 (2)", startedOn: null })).toBe("2026-03-01");
    expect(startDay({ name: "春季卡", startedOn: null })).toBeNull();
  });
  it("says why the list is empty", () => {
    expect(pickerEmpty([], [], "")).toBe("no-batches");
    const done = [b({ untaggedEventCount: 0 })];
    expect(pickerEmpty(done, filterPickerBatches(done, "", true), "")).toBe("nothing-pending");
    expect(pickerEmpty(all, filterPickerBatches(all, "zzz", false), "zzz")).toBe("no-match");
    expect(pickerEmpty(all, filterPickerBatches(all, "", true), "")).toBeNull();
  });
  it("words the pending count and wraps the arrow keys", () => {
    expect(taggedLine({ untaggedEventCount: 3, eventCount: 12 })).toBe("已標 9 / 12");
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

import { sheetScopeText } from "../src/lib/eventSheet";
describe("event sheet scope text", () => {
  it("names the project range in words", () => {
    expect(sheetScopeText({ batchLabel: "", from: "", to: "", tagged: "", q: "" })).toBe("全部布設與批次");
    expect(
      sheetScopeText({
        deployment: { cameraName: "A01", locationName: "溪谷" },
        batch: { cameraName: "A01" },
        batchLabel: "261011-1014",
        from: "2026-10-01",
        to: "",
        tagged: "untagged",
        q: "CAM005",
      }),
    ).toBe("溪谷、批次 261011-1014、2026-10-01 起、未標記、含「CAM005」");
  });
});
