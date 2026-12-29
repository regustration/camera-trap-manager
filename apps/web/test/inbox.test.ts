import { describe, expect, it } from "vitest";
import { assignHint, defaultDeploymentId, deploymentChoices, fitsDeployment, folderLabel, inboxOverview, scannerStale } from "@/lib/upload/inbox";

const dep = (id: string, cameraName: string, start: string | null, end: string | null, locationName: string | null = null) => ({
  id,
  cameraName,
  locationName,
  deploymentStart: start,
  deploymentEnd: end,
});

describe("fitsDeployment", () => {
  const d = dep("a", "cam", "2026-07-01T00:00:00Z", "2026-10-01T00:00:00Z");
  it("is true when every file time lies inside the period (edges included)", () => {
    expect(fitsDeployment(d, "2026-07-01T00:00:00Z", "2026-10-01T00:00:00Z")).toBe(true);
    expect(fitsDeployment(d, "2026-07-09T00:00:00Z", "2026-07-10T00:00:00Z")).toBe(true);
  });
  it("is false when any file is outside", () => {
    expect(fitsDeployment(d, "2026-06-30T23:59:59Z", "2026-07-10T00:00:00Z")).toBe(false);
    expect(fitsDeployment(d, "2026-07-09T00:00:00Z", "2026-10-01T00:00:01Z")).toBe(false);
  });
  it("an open end means still running; a missing start means no lower bound", () => {
    expect(fitsDeployment(dep("a", "c", "2026-07-01T00:00:00Z", null), "2030-01-01T00:00:00Z", "2030-01-02T00:00:00Z")).toBe(true);
    expect(fitsDeployment(dep("a", "c", null, "2026-10-01T00:00:00Z"), "2000-01-01T00:00:00Z", "2000-01-02T00:00:00Z")).toBe(true);
  });
  it("says nothing fits when the batch has no time range yet", () => {
    expect(fitsDeployment(d, null, null)).toBe(false);
  });
});

describe("deploymentChoices", () => {
  it("lists fitting deployments first, then by name, and never picks one for the person", () => {
    const deps = [
      dep("late", "Z-cam", "2026-11-01T00:00:00Z", null),
      dep("fit-b", "B-cam", "2026-07-01T00:00:00Z", "2026-10-01T00:00:00Z", "山腰"),
      dep("fit-a", "A-cam", "2026-07-01T00:00:00Z", null),
      dep("old", "A-old", "2025-01-01T00:00:00Z", "2025-02-01T00:00:00Z"),
    ];
    const out = deploymentChoices(deps, { mtimeFrom: "2026-07-09T00:00:00Z", mtimeTo: "2026-07-20T00:00:00Z" });
    expect(out.map((c) => [c.id, c.fits])).toEqual([
      ["fit-b", true],
      ["fit-a", true],
      ["old", false],
      ["late", false],
    ]);
    expect(out.map((c) => c.label).slice(0, 2)).toEqual(["山腰", "A-cam"]); // the site names it; the camera only without one
  });
});

describe("scannerStale / folderLabel", () => {
  const now = Date.parse("2026-11-29T10:00:00Z");
  it("flags a scanner that has not run for over two minutes, or never", () => {
    expect(scannerStale("2026-11-29T09:59:00Z", now)).toBe(false);
    expect(scannerStale("2026-11-29T09:57:59Z", now)).toBe(true);
    expect(scannerStale(null, now)).toBe(true);
  });
  it("names loose files", () => {
    expect(folderLabel(null)).toBe("（散檔）");
    expect(folderLabel("SD-01")).toBe("SD-01");
  });
});

describe("defaultDeploymentId", () => {
  const d = (id: string, cameraName: string, start: string, end: string | null = null) => dep(id, cameraName, start, end);
  const batch = (folder: string | null = "SD1") => ({ folder, mtimeFrom: "2026-08-01T00:00:00Z", mtimeTo: "2026-08-20T00:00:00Z" });

  it("preselects the only deployment that fits", () => {
    const deps = [d("old", "cam-a", "2026-01-01T00:00:00Z", "2026-05-01T00:00:00Z"), d("now", "cam-a", "2026-06-01T00:00:00Z")];
    expect(defaultDeploymentId(deps, batch())).toBe("now");
  });
  it("takes the newest deployment when one camera has several that fit", () => {
    const deps = [d("a1", "cam-a", "2026-01-01T00:00:00Z"), d("a2", "cam-a", "2026-06-01T00:00:00Z")];
    expect(defaultDeploymentId(deps, batch())).toBe("a2");
  });
  it("does not guess between cameras, unless the folder is named after one", () => {
    const deps = [d("a", "cam-a", "2026-06-01T00:00:00Z"), d("b", "cam-b", "2026-06-01T00:00:00Z")];
    expect(defaultDeploymentId(deps, batch("SD1"))).toBe("");
    expect(defaultDeploymentId(deps, batch("CAM-B 8月"))).toBe("b");
  });
  it("preselects nothing when no deployment fits or the files have no dates yet", () => {
    expect(defaultDeploymentId([d("x", "cam-a", "2026-09-01T00:00:00Z")], batch())).toBe("");
    expect(defaultDeploymentId([d("x", "cam-a", "2026-06-01T00:00:00Z")], { folder: null, mtimeFrom: null, mtimeTo: null })).toBe("");
  });
});

describe("assignHint", () => {
  const taipei = { timezone: "Asia/Taipei" };
  // 2026-08-31T17:00Z is already 9/1 in Taipei
  const files = { mtimeFrom: "2026-08-31T17:00:00Z", mtimeTo: "2026-09-20T10:00:00Z" };

  it("reads the file days in the deployment's timezone", () => {
    expect(assignHint(files, taipei, undefined)).toMatchObject({ firstDay: "2026-09-01", lastDay: "2026-09-20" });
  });
  it("shows the gap since the previous collection, without judging it", () => {
    const h = assignHint(files, taipei, { retrievedOn: "2026-08-25", name: "n" })!;
    expect(h).toMatchObject({ overlap: false, gapDays: 7 });
    expect(assignHint(files, taipei, { retrievedOn: "2025-01-01", name: null })).toMatchObject({ overlap: false, gapDays: 608 });
  });
  it("collected on the very day the new files start is not an overlap", () => {
    expect(assignHint(files, taipei, { retrievedOn: "2026-09-01", name: null })).toMatchObject({ overlap: false, gapDays: 0 });
  });
  it("warns only when the new files start before the previous collection", () => {
    expect(assignHint(files, taipei, { retrievedOn: "2026-09-05", name: null })).toMatchObject({ overlap: true, gapDays: null });
  });
  it("has nothing to say before the files have dates, and no gap for a first card", () => {
    expect(assignHint({ mtimeFrom: null, mtimeTo: null }, taipei, undefined)).toBeNull();
    expect(assignHint(files, taipei, undefined)).toMatchObject({ previous: null, overlap: false, gapDays: null });
  });
});

describe("inboxOverview keeps the three states apart", () => {
  const now = Date.parse("2026-11-29T10:00:00Z");
  const b = (status: "PENDING_ASSIGN" | "ASSIGNED" | "PROCESSING" | "REVIEW") => ({ status });
  it("never scanned, stale and fresh", () => {
    expect(inboxOverview(null, [], now).scan).toBe("never");
    expect(inboxOverview({ scannedAt: "2026-11-29T09:00:00Z" }, [], now).scan).toBe("stale");
    expect(inboxOverview({ scannedAt: "2026-11-29T09:59:30Z" }, [], now).scan).toBe("fresh");
  });
  it("counts waiting, working and warned separately", () => {
    const o = inboxOverview(null, [b("PENDING_ASSIGN"), b("PENDING_ASSIGN"), b("ASSIGNED"), b("PROCESSING"), b("REVIEW")], now);
    expect([o.waiting, o.working, o.warned]).toEqual([2, 2, 1]);
  });
});
