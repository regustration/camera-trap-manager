import { describe, expect, it } from "vitest";
import { computeStats, defaultView, drawAt, reportCharts, exploreChart, exploreOptions, filterStats, toPublicStats } from "../src/report-browser.ts";

const D = (iso: string) => new Date(iso);
const dep = (id: string, location: string) => ({
  id, cameraName: id, locationName: location, latitude: null, longitude: null, timezone: "Asia/Taipei",
  start: D("2026-07-01T00:00:00Z"), end: D("2026-09-01T00:00:00Z"), firstMedia: null, lastMedia: null, files: 1,
});
const ev = (d: string, at: string, sp: string) => ({ deploymentId: d, startAt: D(at), endAt: D(at), observations: [{ type: "animal", speciesId: sp, count: 1 }] });
const stats = computeStats({
  deployments: [dep("a", "甲"), dep("b", "乙")],
  events: [ev("a", "2026-07-02T10:00:00Z", "deer"), ev("b", "2026-08-03T10:00:00Z", "deer"), ev("b", "2026-08-04T15:00:00Z", "boar")],
  species: new Map([["deer", { name: "山羌", scientificName: null }], ["boar", { name: "野豬", scientificName: null }]]),
  now: D("2026-12-01T00:00:00Z"),
});

describe("filterStats", () => {
  it("changes nothing that matters when everything is chosen", () => {
    const all = filterStats(stats, { species: null, site: null });
    expect(all.hourly).toEqual(stats.hourly);
    expect(all.monthly).toEqual(stats.monthly);
    expect(all.species.map((s) => [s.name, s.detections, s.deployments])).toEqual(stats.species.map((s) => [s.name, s.detections, s.deployments]));
    expect(all.summary.detections).toBe(stats.summary.detections);
  });

  it("keeps one site, with that site's effort", () => {
    const b = filterStats(stats, { species: null, site: 1 });
    expect(b.summary.cameraDays).toBe(stats.deployments[1]!.cameraDays);
    expect(b.species.map((s) => [s.name, s.detections])).toEqual([["山羌", 1], ["野豬", 1]]);
    expect(b.monthly.find((m) => m.month === "2026-07")!.detections).toBe(0);
    expect(b.deployments).toHaveLength(1);
  });

  it("survives the public whitelist, and works without the breakdown in older snapshots", () => {
    const open = toPublicStats(stats);
    expect(open.cube).toEqual(stats.cube);
    const { cube: _, ...old } = open;
    expect(exploreOptions(old, "species")).toMatchObject({ species: true, site: false });
    expect(exploreOptions(old, "monthly")).toMatchObject({ species: false, site: false });
    expect(filterStats(old, { species: [1], site: null }).species).toHaveLength(1);
  });
});

describe("exploreChart", () => {
  it("draws every form it offers", () => {
    for (const key of ["species", "monthly", "deployments", "trend", "hourly", "speciesTable"]) {
      const o = exploreOptions(stats, key)!;
      for (const kind of o.kinds.length ? o.kinds : (["bar"] as const))
        for (const axis of o.axes.length ? o.axes : (["hour"] as const)) {
          const out = exploreChart(stats, key, "RAI", { ...defaultView(), species: [0], kind, axis });
          expect(out.type).not.toBe("empty");
          if (out.type === "svg") expect(out.svg).not.toContain("NaN");
        }
    }
    expect(exploreChart(stats, "species", "RAI", { ...defaultView(), species: [] }).type).toBe("empty");
  });
});

describe("drawing for a narrow page", () => {
  const stats = computeStats({ deployments: [], events: [], species: new Map() });
  const widths = () => reportCharts(stats).map((c) => Number(/ width="(\d+)"/.exec(c.svg)![1]));

  it("draws at the page width and goes back to the full width afterwards", () => {
    const full = widths();
    expect(new Set(drawAt(360, widths))).toEqual(new Set([360]));
    expect(widths()).toEqual(full);
    expect(drawAt(900, widths)).toEqual(full);
  });
});
