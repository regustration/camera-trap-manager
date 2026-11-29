import { describe, expect, it } from "vitest";
import { deploymentChoices, fitsDeployment, folderLabel, scannerStale } from "../src/inbox";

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
      ["fit-a", true],
      ["fit-b", true],
      ["old", false],
      ["late", false],
    ]);
    expect(out[1]!.label).toBe("B-cam · 山腰");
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
