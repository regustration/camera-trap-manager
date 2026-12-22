import { describe, expect, it } from "vitest";
import { draftFor, needsNext, resuggest, shortDay, toInput, validateDraft } from "../src/lib/trips";
import type { TripVisit } from "../src/api";

const visit = (over: Partial<TripVisit> = {}): TripVisit => ({
  id: "v", tripId: "t", deploymentId: "d", status: "PENDING", dueOn: "2026-05-01", actualOn: null, result: null, sdSwapped: false,
  batterySwapped: false, issues: [], batteryPercent: null, clockOffsetSec: null, scheduleAfter: null, nextRetrievalOn: null,
  scheduleApplied: false, notes: null, version: 0, savedAt: null, importBatchId: null, importState: null, importBatch: null, photos: [],
  deployment: { id: "d", cameraName: "A01", brand: "BROWNING", locationName: "溪谷", timezone: "Asia/Taipei" }, ...over,
});
const ok = { actual: "valid", next: "valid" };

describe("visit draft", () => {
  it("starts on the planned day and suggests the next one from the cycle", () => {
    const d = draftFor(visit(), "2026-05-10", 2);
    expect(d.actualOn).toBe("2026-05-10");
    expect(d.nextRetrievalOn).toBe("2026-07-10");
    expect(validateDraft(d, ok)).toBe("");
    expect(toInput(d)).toMatchObject({ actualOn: "2026-05-10", nextRetrievalOn: "2026-07-10", result: "COLLECTED", version: 0 });
  });
  it("moves the suggestion with the visit day and cycle until the day is set by hand", () => {
    const d = draftFor(visit(), "2026-05-10", 2);
    d.actualOn = "2026-12-31";
    resuggest(d);
    expect(d.nextRetrievalOn).toBe("2027-02-28");
    d.nextRetrievalOn = "2027-03-05";
    d.nextByHand = true;
    d.actualOn = "2027-01-01";
    resuggest(d);
    expect(d.nextRetrievalOn).toBe("2027-03-05");
  });
  it("asks for a later next day only when this visit decides one", () => {
    const d = draftFor(visit(), "2026-05-10", null);
    expect(validateDraft(d, ok)).toMatch(/下次回收日/);
    d.nextRetrievalOn = "2026-05-10";
    expect(validateDraft(d, ok)).toMatch(/晚於/);
    d.result = "NOT_REACHED";
    expect(needsNext(d)).toBe(false);
    expect(validateDraft(d, ok)).toBe("");
    expect(toInput(d).nextRetrievalOn).toBeNull();
    d.result = "COLLECTED";
    d.scheduleAfter = "PAUSED";
    expect(validateDraft(d, ok)).toBe("");
  });
  it("blocks unfinished or impossible dates and out-of-range battery", () => {
    const d = draftFor(visit(), "2026-05-10", 2);
    expect(validateDraft(d, { actual: "partial", next: "valid" })).toMatch(/出勤日期/);
    expect(validateDraft(d, { actual: "valid", next: "invalid" })).toMatch(/下次回收日/);
    d.actualOn = null;
    expect(validateDraft(d, ok)).toMatch(/出勤日期/);
    d.actualOn = "2026-05-10";
    d.batteryPercent = 120;
    expect(validateDraft(d, ok)).toMatch(/電量/);
  });
  it("shows the saved values of a recorded visit and keeps its version", () => {
    const d = draftFor(visit({ status: "DONE", version: 3, actualOn: "2026-05-10", result: "NO_DATA", nextRetrievalOn: "2026-07-10", scheduleAfter: "ACTIVE", notes: "空卡" }), "2026-05-01", 2);
    expect(d).toMatchObject({ version: 3, result: "NO_DATA", actualOn: "2026-05-10", nextRetrievalOn: "2026-07-10", notes: "空卡" });
  });
  it("formats short days", () => {
    expect(shortDay("2026-07-05")).toBe("7/5");
    expect(shortDay(null)).toBe("—");
  });
});

import { IMPORT_LABEL, batchLine, dayClashOf, importTone, waitingVisitFor } from "../src/lib/trips";

describe("P9 import state helpers", () => {
  it("names every state and keeps imported as the only finished one", () => {
    expect(IMPORT_LABEL.none).toBe("待匯入");
    expect(IMPORT_LABEL.failed).toContain("重試");
    expect(importTone("imported")).toBe("ok");
    expect(importTone("failed")).toBe("pending");
    expect(importTone("running")).toBe("muted");
  });
  it("picks the first visit still waiting for its card on that deployment", () => {
    const items = [
      { id: "a", deploymentId: "d1", importState: "running" },
      { id: "b", deploymentId: "d1", importState: "failed" },
      { id: "c", deploymentId: "d2", importState: "none" },
    ];
    expect(waitingVisitFor(items, "d1")?.id).toBe("b");
    expect(waitingVisitFor(items, "d2")?.id).toBe("c");
    expect(waitingVisitFor(items, "d3")).toBeNull();
  });
  it("describes the batch line and reads a date clash", () => {
    expect(batchLine(null)).toBe("尚未連結批次");
    expect(batchLine({ name: "20260501-0510", retrievedOn: "2026-05-10", mediaCount: 12, fileCount: 12 })).toBe("20260501-0510 · 12 個檔案");
    expect(dayClashOf({ error: "date_mismatch", visitDay: "2026-05-10", batchDay: "2026-05-12" })).toEqual({ visitDay: "2026-05-10", batchDay: "2026-05-12" });
    expect(dayClashOf({ error: "other" })).toBeNull();
    expect(dayClashOf(undefined)).toBeNull();
  });
  it("R1: a card short of files is its own state, still waiting, and the line says how many are missing", () => {
    expect(IMPORT_LABEL.partial).toContain("缺件");
    expect(importTone("partial")).toBe("pending");
    const items = [{ id: "p", deploymentId: "d1", importState: "partial" }];
    expect(waitingVisitFor(items, "d1")?.id).toBe("p");
    expect(batchLine({ name: "0501-0510", retrievedOn: "2026-05-10", mediaCount: 1, fileCount: 1, expected: 2, missing: 1, verifiable: true })).toBe("0501-0510 · 1 個檔案 · 還缺 1 個（預計 2 個）");
    expect(batchLine({ name: null, retrievedOn: "2026-05-10", mediaCount: 3, fileCount: 3, verifiable: false })).toContain("無法確認是否完整");
  });
});

import { fileCountLabel, starsLabel } from "../src/lib/eventCards";

describe("event card wording", () => {
  it("counts videos as 支 and photos as 張, mixed ones on separate parts", () => {
    expect(fileCountLabel({ videoCount: 3, photoCount: 0 })).toBe("3 支");
    expect(fileCountLabel({ videoCount: 0, photoCount: 1 })).toBe("1 張");
    expect(fileCountLabel({ videoCount: 2, photoCount: 1 })).toBe("2 支 · 1 張");
  });
  it("shows the best star of the event and nothing when unrated", () => {
    expect(starsLabel(3)).toBe("★★★");
    expect(starsLabel(1)).toBe("★");
    expect(starsLabel(null)).toBe("");
  });
});
