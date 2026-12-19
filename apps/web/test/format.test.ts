import { describe, expect, it } from "vitest";
import {
  formatCoords,
  numOrNull,
  parseCoordinatePair,
  toInputValue,
  describeObservation,
  canEditRole,
  isAdminRole,
  canUseImport,
  formatBytes,
  formatDuration,
  formatInstant,
  formatInstantRange,
  formatOffset,
  formatWall,
  issueDetails,
  parseIssues,
  summarizeObservations,
  wallFromInput,
} from "@/lib/format";

describe("format", () => {
  it("formatWall reads fields literally", () => {
    expect(formatWall("2022-01-22T19:32:02.000Z")).toBe("2022-01-22 19:32:02");
  });

  it("formatInstantRange uses slashes and drops the end date when it is the same day", () => {
    expect(formatInstantRange("2026-09-20T11:29:34Z", "2026-09-20T11:30:21Z", "Asia/Taipei")).toBe("2026/09/20 19:29:34 ～ 19:30:21");
    // local midnight crossing: 23:59 → 00:01 next day shows the end date
    expect(formatInstantRange("2026-09-20T15:59:50Z", "2026-09-20T16:01:10Z", "Asia/Taipei")).toBe("2026/09/20 23:59:50 ～ 2026/09/21 00:01:10");
  });
  it("formatInstant converts to the deployment timezone", () => {
    expect(formatInstant("2026-07-22T02:09:00.000Z", "Asia/Taipei")).toBe("2026-07-22 10:09:00");
    expect(formatInstant("2026-07-22T02:09:00.000Z", "UTC")).toBe("2026-07-22 02:09:00");
  });

  it("wallFromInput accepts datetime-local values with or without seconds", () => {
    expect(wallFromInput("2026-07-15T08:00")).toBe("2026-07-15T08:00:00Z");
    expect(wallFromInput("2026-07-15T08:00:30")).toBe("2026-07-15T08:00:30Z");
    expect(wallFromInput("")).toBeNull();
    expect(wallFromInput("2026-07-15")).toBeNull();
  });

  it("formatOffset", () => {
    expect(formatOffset(0)).toBe("+0 天 00:00:00");
    expect(formatOffset(-3661)).toBe("-0 天 01:01:01");
    expect(formatOffset(1270 * 86400 + 12 * 3600 + 28 * 60)).toBe("+1,270 天 12:28:00");
  });

  it("formatBytes / formatDuration", () => {
    expect(formatBytes(141_768_095)).toBe("141.8 MB");
    expect(formatBytes(20_161_664)).toBe("20.2 MB");
    expect(formatDuration(30.25)).toBe("30 秒");
    expect(formatDuration(75)).toBe("1:15");
    expect(formatDuration(null)).toBe("—");
  });

  it("parseCoordinatePair accepts common paste formats and rejects nonsense", () => {
    expect(parseCoordinatePair("24.5, 121.2")).toEqual({ lat: 24.5, lon: 121.2 });
    expect(parseCoordinatePair(" 24.5 121.2 ")).toEqual({ lat: 24.5, lon: 121.2 });
    expect(parseCoordinatePair("24.51234°, 121.2°")).toEqual({ lat: 24.51234, lon: 121.2 });
    expect(parseCoordinatePair("-33.9,151.2")).toEqual({ lat: -33.9, lon: 151.2 });
    expect(parseCoordinatePair("91, 10")).toBeNull();
    expect(parseCoordinatePair("10, 181")).toBeNull();
    expect(parseCoordinatePair("24.5")).toBeNull();
    expect(parseCoordinatePair("a, b")).toBeNull();
    expect(parseCoordinatePair("")).toBeNull();
  });

  it("formatCoords / toInputValue / numOrNull", () => {
    expect(formatCoords(24.5, 121.2)).toBe("24.50000, 121.20000");
    expect(formatCoords(null, 121.2)).toBe("—");
    expect(toInputValue("2026-07-01T08:00:00")).toBe("2026-07-01T08:00");
    expect(toInputValue(null)).toBe("");
    expect(numOrNull("")).toBeNull();
    expect(numOrNull("0")).toBe(0);
    expect(numOrNull("1.5")).toBe(1.5);
    expect(numOrNull("abc")).toBeNull();
  });

  it("describeObservation", () => {
    const base = { type: "animal", speciesName: "山羌", count: 1, lifeStage: null, sex: null };
    expect(describeObservation(base)).toBe("山羌");
    expect(describeObservation({ ...base, count: 2, lifeStage: "adult", sex: "female" })).toBe("山羌 ×2 · 成體 · 雌");
    expect(describeObservation({ ...base, type: "blank", speciesName: null })).toBe("沒有動物（空拍）");
    expect(describeObservation({ ...base, type: "unclassified", speciesName: null })).toBe("尚未分類");
  });

  it("summarizeObservations merges one species whatever the sex", () => {
    const a = { type: "animal", speciesId: "s1", speciesName: "山羌", count: 1 };
    expect(summarizeObservations([a, { ...a }]).map((c) => c.label)).toEqual(["山羌 ×2"]);
    expect(summarizeObservations([{ ...a, count: 2 }, { ...a, count: null }]).map((c) => c.label)).toEqual(["山羌 ×3"]);
    expect(summarizeObservations([a, { ...a, speciesId: "s2", speciesName: "水鹿" }]).map((c) => c.label)).toEqual(["山羌", "水鹿"]);
    expect(summarizeObservations([{ type: "blank", speciesName: null, count: null }]).map((c) => c.label)).toEqual(["沒有動物（空拍）"]);
  });

  it("role helpers", () => {
    expect(canEditRole("VIEWER")).toBe(false);
    expect(canEditRole("EDITOR")).toBe(true);
    expect(canEditRole("ADMIN")).toBe(true);
    expect(canEditRole(undefined)).toBe(false);
    expect(isAdminRole("EDITOR")).toBe(false);
    expect(isAdminRole("ADMIN")).toBe(true);
    // importing (inbox, web upload) is for project administrators only
    expect(canUseImport("ADMIN")).toBe(true);
    expect(canUseImport("EDITOR")).toBe(false);
    expect(canUseImport("VIEWER")).toBe(false);
    expect(canUseImport(undefined)).toBe(false);
  });

  it("parseIssues splits the stored note and marks warnings", () => {
    const note =
      "BEFORE_DEPLOYMENT: Before deployment start 2026-07-01T00:00:00.000Z; SOURCE_MISMATCH: Container time and file modified time disagree (mtime may be lost by copy/upload)";
    expect(parseIssues(note)).toEqual([
      { code: "BEFORE_DEPLOYMENT", label: "早於布設期間", warning: false },
      { code: "SOURCE_MISMATCH", label: "檔案修改時間不一致", warning: true },
    ]);
    expect(parseIssues(null)).toEqual([]);
  });

  it("issueDetails words each issue in Chinese with its times in the deployment zone", () => {
    const note =
      "AFTER_DEPLOYMENT: After deployment end 2026-09-30T04:00:00.000Z; BATCH_OUTLIER: Far from the rest of the batch; FILENAME_DATE_MISMATCH: MMDD in filename differs from recorded date";
    expect(issueDetails(note, "Asia/Taipei")).toEqual(["布設結束於 2026-09-30 12:00", "", "檔名裡的月日和記錄的日期不同"]);
    expect(issueDetails("FUTURE: Time 2030-01-01T10:30:15.000Z is in the future", "UTC")[0]).toBe("這個時間（2030-01-01 10:30:15）比現在晚超過一天");
    expect(issueDetails(null, "UTC")).toEqual([]);
  });
});

import { describeOverlay, overlayMismatches } from "@/lib/format";

const ov = (over: object = {}) => ({
  read: true,
  cameraName: null,
  temperatureC: null,
  pressureInHg: null,
  time: null,
  nameMatches: null,
  ...over,
});

describe("describeOverlay", () => {
  it("is pending until the worker has read the strip", () => {
    expect(describeOverlay(ov({ read: false }))).toEqual({ state: "pending", parts: [] });
  });
  it("lists what was legible, in a fixed order", () => {
    expect(describeOverlay(ov({ cameraName: "CORE_CAM", temperatureC: 27 }))).toEqual({ state: "ok", parts: ["CORE_CAM", "27°C"] });
    expect(describeOverlay(ov({ cameraName: "CAMERA1", temperatureC: -3, pressureInHg: 29.4 })).parts).toEqual([
      "CAMERA1",
      "-3°C",
      "29.40 inHg",
    ]);
    expect(describeOverlay(ov({ temperatureC: 0 })).parts).toEqual(["0°C"]); // zero is a reading, not "missing"
  });
  it("says 'empty' when it was read but nothing was legible", () => {
    expect(describeOverlay(ov())).toEqual({ state: "empty", parts: [] });
  });
});

describe("overlayMismatches", () => {
  it("counts only a definite mismatch, never 'cannot tell'", () => {
    const rows = [ov({ nameMatches: true }), ov({ nameMatches: false }), ov({ nameMatches: null }), ov({ nameMatches: false })].map((overlay) => ({ overlay }));
    expect(overlayMismatches(rows)).toHaveLength(2);
  });
});

import { eventSummary } from "@/lib/format";

describe("eventSummary", () => {
  it("splits the start into date and time in the deployment's timezone", () => {
    // 2026-07-22 15:30Z is 23:30 on the 22nd in Taipei and 11:30 in New York
    const e = { startAt: "2026-07-22T15:30:00.000Z", media: [{ durationSec: 30 }] };
    expect(eventSummary(e, "Asia/Taipei")).toMatchObject({ date: "2026-07-22", time: "23:30:00" });
    expect(eventSummary(e, "America/New_York")).toMatchObject({ date: "2026-07-22", time: "11:30:00" });
    // the date can differ by timezone, not just the hour
    expect(eventSummary({ ...e, startAt: "2026-07-22T16:30:00.000Z" }, "Asia/Taipei").date).toBe("2026-07-23");
  });
  it("counts the files and adds up their durations", () => {
    const s = eventSummary({ startAt: "2026-07-22T00:00:00.000Z", media: [{ durationSec: 30 }, { durationSec: 15.5 }, { durationSec: null }] }, "UTC");
    expect(s.files).toBe(3);
    expect(s.durationSec).toBe(45.5);
  });
  it("has no duration when none is known, and copes with an event without files", () => {
    expect(eventSummary({ startAt: "2026-07-22T00:00:00.000Z", media: [{ durationSec: null }] }, "UTC").durationSec).toBeNull();
    expect(eventSummary({ startAt: "2026-07-22T00:00:00.000Z", media: [] }, "UTC")).toMatchObject({ files: 0, durationSec: null });
  });
});
