import { describe, expect, it } from "vitest";
import { type FeaturedCandidate, batchBlocks, buildNotionBlocks, buildReportText, pickFeatured } from "../src/report.ts";
import { computeStats } from "../src/stats.ts";

const c = (mediaId: string, speciesId: string | null, rating: number | null, day: number, deleted = false): FeaturedCandidate => ({
  mediaId,
  speciesId,
  rating,
  takenAt: new Date(Date.UTC(2026, 0, day)),
  deleted,
});

describe("pickFeatured", () => {
  it("takes the top 3 by rating, newer first on ties", () => {
    const got = pickFeatured([c("a", "s1", 3, 1), c("b", "s1", 5, 1), c("c", "s1", 5, 2), c("d", "s1", 4, 1), c("e", "s1", 1, 9)]);
    expect(got.map((x) => x.mediaId)).toEqual(["c", "b", "d"]);
  });
  it("gives fewer than 3 when fewer are rated, and skips unrated and deleted media", () => {
    const got = pickFeatured([c("a", "s1", null, 1), c("b", "s1", 4, 1, true), c("c", "s1", 2, 1)]);
    expect(got.map((x) => x.mediaId)).toEqual(["c"]);
  });
  it("groups per species in the given order, unknown species last", () => {
    const got = pickFeatured([c("a", "s2", 5, 1), c("b", "s1", 5, 1), c("c", null, 5, 1)], ["s1", "s2"]);
    expect(got.map((x) => x.mediaId)).toEqual(["b", "a", "c"]);
  });
});

describe("report text and blocks", () => {
  const stats = computeStats({ deployments: [], events: [], species: new Map() });
  it("builds a draft from an empty snapshot without crashing", () => {
    expect(buildReportText(stats, "測試專案")).toContain("測試專案");
  });
  it("shows a download link and falls back to text when there is none", () => {
    const blocks = buildNotionBlocks({
      title: "t",
      bodyText: "第一段\n\n第二段",
      charts: [{ uploadId: "u1", caption: "月份" }],
      items: [
        { speciesId: "s1", speciesName: "山羌", filename: "a.mp4", type: "VIDEO", takenAt: new Date(0), rating: 5, sizeBytes: 5_000_000, thumbUploadId: "u2", shareUrl: "https://u.pcloud.link/x" },
        { speciesId: "s1", speciesName: "山羌", filename: "b.jpg", type: "PHOTO", takenAt: new Date(0), rating: null, sizeBytes: 1000, thumbUploadId: null, shareUrl: null },
      ],
    });
    const json = JSON.stringify(blocks);
    expect(json).toContain("https://u.pcloud.link/x");
    expect(json).toContain("無下載連結");
    expect(blocks.filter((b) => b.type === "image")).toHaveLength(2);
  });
  it("splits into batches of at most 100", () => {
    expect(batchBlocks(Array.from({ length: 250 }, (_, i) => i)).map((b) => b.length)).toEqual([100, 100, 50]);
  });
});

describe("report charts", () => {
  it("renders only the selected charts, in catalog order", async () => {
    const { reportCharts, REPORT_CHART_KEYS } = await import("../src/report-charts.ts");
    const empty = computeStats({ deployments: [], events: [], species: new Map() });
    expect(reportCharts(empty).map((c) => c.key)).toEqual(["overview", "species", "deployments", "monthly", "trend", "hourly", "accumulation", "effort"]);
    expect(reportCharts(empty, ["hourly", "overview"]).map((c) => c.key)).toEqual(["overview", "hourly"]);
    // Reports made before the newer charts existed have no such data: they say so instead of failing.
    const old = { ...empty } as Record<string, unknown>;
    delete old.accumulation;
    delete old.trend;
    for (const c of reportCharts(old as never)) expect(c.svg.startsWith("<svg")).toBe(true);
    expect(reportCharts(empty, [])).toEqual([]);
    expect(REPORT_CHART_KEYS).toContain("speciesTable");
  });

  it("hourly heatmap: total count per species instead of a peak, no numbers in the cells, ticks on cell edges", async () => {
    const { hourlyChartSvg } = await import("../src/report-charts.ts");
    const empty = computeStats({ deployments: [], events: [], species: new Map() });
    const hourly = new Array<number>(24).fill(0);
    hourly[3] = 9;
    hourly[23] = 4;
    hourly[10] = 1;
    const sp = (name: string, h: number[]) => ({ speciesId: name, name, scientificName: null, events: 1, detections: 1, individuals: 1, deployments: 1, firstSeen: new Date(), lastSeen: new Date(), rai: 1, hourly: h });
    const svg = hourlyChartSvg({ ...empty, species: [sp("A", hourly)] } as never);
    expect(svg).toContain(">14</tspan> 次"); // 9 + 4 + 1
    expect(svg).not.toContain("高峰");
    // no count is written inside a cell: those texts used to be 10.5px
    expect(svg).not.toContain('font-size="10.5"');
    // ticks 00, 03 … 24: the closing 24 sits on the right edge
    for (const t of ["00", "03", "21", "24"]) expect(svg).toContain(`>${t}</text>`);
  });

  it("renders valid-looking SVG for empty and filled stats, escaping names", async () => {
    const { reportCharts, speciesChartSvg } = await import("../src/report-charts.ts");
    const empty = computeStats({ deployments: [], events: [], species: new Map() });
    for (const c of reportCharts(empty)) expect(c.svg.startsWith("<svg")).toBe(true);
    const filled = { ...empty, species: [{ speciesId: "s", name: "A<&>B", scientificName: null, events: 1, detections: 3, individuals: 1, deployments: 1, firstSeen: new Date(), lastSeen: new Date(), rai: 1, hourly: [] }] };
    const svg = speciesChartSvg(filled as never);
    expect(svg).toContain("A&lt;&amp;&gt;B");
    expect(svg).not.toContain("A<&>B");
  });
});
