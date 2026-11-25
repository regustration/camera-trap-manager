import { describe, expect, it } from "vitest";
import {
  type Correction,
  anchorOffsetSec,
  applyOffset,
  assessTime,
  findBatchOutliers,
  resolveOffset,
  resolveTime,
  wallFromInstant,
  wallFromIso,
  wallToUtc,
} from "../src/time.ts";

const TPE = "Asia/Taipei";
const dep = { tz: TPE, start: new Date("2026-07-01T00:00:00Z"), end: new Date("2026-10-01T00:00:00Z") };
const now = new Date("2026-11-25T00:00:00Z");

describe("wall clock <-> UTC", () => {
  it("treats the ffprobe Z as wall clock, not UTC", () => {
    expect(wallToUtc(wallFromIso("2026-07-22T10:09:00.000000Z"), TPE).toISOString()).toBe("2026-07-22T02:09:00.000Z");
  });

  it("handles DST zones", () => {
    expect(wallToUtc(new Date("2026-07-22T12:00:00Z"), "America/New_York").toISOString()).toBe("2026-07-22T16:00:00.000Z");
    expect(wallToUtc(new Date("2026-01-22T12:00:00Z"), "America/New_York").toISOString()).toBe("2026-01-22T17:00:00.000Z");
  });

  it("round-trips instant -> wall -> instant", () => {
    const t = new Date("2026-09-29T07:51:52Z");
    expect(wallToUtc(wallFromInstant(t, TPE), TPE).toISOString()).toBe(t.toISOString());
  });
});

describe("corrections", () => {
  it("anchor offset = true - raw", () => {
    const raw = new Date("2022-01-22T19:32:02Z");
    const truth = new Date("2026-07-15T08:00:00Z");
    expect(applyOffset(raw, anchorOffsetSec(raw, truth)).toISOString()).toBe(truth.toISOString());
  });

  const c = (id: string, offsetSec: number, createdAt: string, extra: Partial<Correction> = {}): Correction => ({
    id,
    offsetSec,
    createdAt: new Date(createdAt),
    ...extra,
  });

  it("newest matching correction wins; reverted ones are ignored", () => {
    const raw = new Date("2022-01-22T19:32:02Z");
    const list = [c("a", 100, "2026-11-01T00:00:00Z"), c("b", 200, "2026-11-02T00:00:00Z")];
    expect(resolveOffset(raw, list)).toEqual({ offsetSec: 200, correctionId: "b" });
    list[1]!.revertedAt = new Date();
    expect(resolveOffset(raw, list)).toEqual({ offsetSec: 100, correctionId: "a" });
  });

  it("respects the raw time range", () => {
    const inside = new Date("2022-01-22T19:32:02Z");
    const outside = new Date("2026-07-22T10:00:00Z");
    const range = { rawFrom: new Date("2022-01-01T00:00:00Z"), rawTo: new Date("2022-12-31T00:00:00Z") };
    const list = [c("r", 500, "2026-11-01T00:00:00Z", range)];
    expect(resolveOffset(inside, list).offsetSec).toBe(500);
    expect(resolveOffset(outside, list).offsetSec).toBe(0);
  });
});

describe("assessTime", () => {
  const base = { deployment: dep, now };
  it("accepts a normal time", () => {
    expect(assessTime({ ...base, wall: new Date("2026-07-22T10:09:00Z") })).toEqual([]);
  });
  it("flags before deployment, after deployment, future", () => {
    const codes = (w: string) => assessTime({ ...base, wall: new Date(w) }).map((i) => i.code);
    expect(codes("2022-01-22T19:32:02Z")).toEqual(["BEFORE_DEPLOYMENT"]);
    expect(codes("2026-10-20T00:00:00Z")).toEqual(["AFTER_DEPLOYMENT"]);
    expect(codes("2030-01-01T00:00:00Z")).toContain("FUTURE");
  });
  it("tolerates a few days of slack around the window", () => {
    expect(assessTime({ ...base, wall: new Date("2026-10-02T00:00:00Z") })).toEqual([]);
  });
  it("flags container vs mtime disagreement and filename date mismatch", () => {
    const wall = new Date("2026-07-22T10:09:00Z");
    const codes = assessTime({
      ...base,
      wall,
      mtimeWall: new Date("2026-07-23T10:09:00Z"),
      filenameMonthDay: { month: 7, day: 9 },
    }).map((i) => i.code);
    expect(codes).toEqual(["SOURCE_MISMATCH", "FILENAME_DATE_MISMATCH"]);
  });
});

describe("findBatchOutliers", () => {
  it("flags the one wrong clock in a batch", () => {
    const walls = ["2026-07-09", "2026-07-22", "2026-07-22", "2022-01-22", "2026-08-01"].map((d) => new Date(`${d}T10:00:00Z`));
    expect(findBatchOutliers(walls)).toEqual([false, false, false, true, false]);
  });
  it("does not guess on tiny batches", () => {
    expect(findBatchOutliers([new Date("2022-01-01"), new Date("2026-01-01")])).toEqual([false, false]);
  });
});

describe("resolveTime", () => {
  it("prefers EXIF, then container, then mtime", () => {
    const a = new Date("2026-07-22T10:00:00Z");
    const b = new Date("2026-07-22T11:00:00Z");
    expect(resolveTime({ exifWall: a, containerWall: b, deployment: dep, now }).cameraTimeSource).toBe("EXIF");
    expect(resolveTime({ containerWall: b, mtimeWall: a, deployment: dep, now }).cameraTimeSource).toBe("CONTAINER");
    expect(resolveTime({ mtimeWall: a, deployment: dep, now }).cameraTimeSource).toBe("FILE_MTIME");
  });

  it("marks a corrected wrong clock CORRECTED and keeps the raw time", () => {
    const raw = new Date("2022-01-22T19:32:02Z");
    const offsetSec = anchorOffsetSec(raw, new Date("2026-07-15T08:00:00Z"));
    const r = resolveTime({
      containerWall: raw,
      mtimeWall: raw,
      deployment: dep,
      corrections: [{ id: "c1", offsetSec, createdAt: now }],
      filenameMonthDay: { month: 1, day: 22 },
      now,
    });
    expect(r.timeStatus).toBe("CORRECTED");
    expect(r.cameraTimeRaw.toISOString()).toBe(raw.toISOString());
    expect(r.takenAt.toISOString()).toBe("2026-07-15T00:00:00.000Z");
    expect(r.issues).toEqual([]);
  });

  it("a lost/changed file mtime is only a warning: status stays OK", () => {
    const r = resolveTime({
      containerWall: new Date("2026-07-09T17:48:39Z"),
      mtimeWall: new Date("2026-11-25T09:00:00Z"), // e.g. file copied later, mtime reset
      deployment: dep,
      now,
    });
    expect(r.timeStatus).toBe("OK");
    expect(r.issues).toEqual([expect.objectContaining({ code: "SOURCE_MISMATCH", severity: "WARNING" })]);
  });

  it("a filename MMDD that disagrees with the recorded date is only a warning", () => {
    const r = resolveTime({
      containerWall: new Date("2026-07-22T10:09:00Z"),
      filenameMonthDay: { month: 7, day: 9 },
      deployment: dep,
      now,
    });
    expect(r.timeStatus).toBe("OK");
    expect(r.issues).toEqual([expect.objectContaining({ code: "FILENAME_DATE_MISMATCH", severity: "WARNING" })]);
  });

  it("a warning does not hide a real problem", () => {
    const r = resolveTime({
      containerWall: new Date("2022-01-22T19:32:02Z"),
      mtimeWall: new Date("2026-11-25T09:00:00Z"),
      deployment: dep,
      now,
    });
    expect(r.timeStatus).toBe("SUSPECT");
    expect(r.issues.map((i) => i.code).sort()).toEqual(["BEFORE_DEPLOYMENT", "SOURCE_MISMATCH"]);
  });

  it("throws without any time source", () => {
    expect(() => resolveTime({ deployment: dep })).toThrow();
  });
});
