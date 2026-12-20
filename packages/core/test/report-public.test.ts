import { describe, expect, it } from "vitest";
import { reportCharts } from "../src/report-charts.ts";
import {
  buildReportMarkdown,
  checkReportRefs,
  expandStats,
  findUnknownStats,
  hasBlockingIssues,
  parseAttributes,
  parseReportMarkdown,
} from "../src/report-markdown.ts";
import { ReportPayloadError, buildReportPayload, toPublicStats, validateReportMarkdown } from "../src/report-public.ts";
import { buildReportText } from "../src/report.ts";
import { type StatsDeployment, type StatsEvent, computeStats } from "../src/stats.ts";

const D = (iso: string) => new Date(iso);
const species = new Map([
  ["sp-uuid-deer", { name: "山羌", scientificName: "Muntiacus reevesi" }],
  ["sp-uuid-boar", { name: "野豬", scientificName: null, alien: false }],
]);
const dep = (over: Partial<StatsDeployment> = {}): StatsDeployment => ({
  id: "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee",
  cameraName: "SECRET-CAM-SERIAL-77",
  locationName: "南湖大山圈谷",
  latitude: 24.36789,
  longitude: 121.44321,
  timezone: "Asia/Taipei",
  start: D("2026-07-01T00:00:00Z"),
  end: D("2026-07-11T00:00:00Z"),
  firstMedia: null,
  lastMedia: null,
  files: 4,
  ...over,
});
const ev = (at: string, speciesId: string, deploymentId = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee"): StatsEvent => ({
  deploymentId,
  startAt: D(at),
  endAt: new Date(D(at).getTime() + 60_000),
  observations: [{ type: "animal", speciesId, count: 1 }],
});
const stats = computeStats({
  deployments: [dep(), dep({ id: "0190aaaa-bbbb-7ccc-8ddd-ffffffffffff", cameraName: "cam-2", locationName: null, latitude: 24.5, longitude: 121.5 })],
  events: [ev("2026-07-02T10:00:00Z", "sp-uuid-deer"), ev("2026-07-03T10:00:00Z", "sp-uuid-boar"), ev("2026-07-04T10:00:00Z", "sp-uuid-deer")],
  species,
  now: D("2026-12-01T00:00:00Z"),
});

describe("parseAttributes", () => {
  it("reads bare and quoted values", () => {
    expect(parseAttributes('key=species max=3 species="台灣 獼猴"')).toEqual({ key: "species", max: "3", species: "台灣 獼猴" });
  });
  it("accepts nothing", () => {
    expect(parseAttributes("")).toEqual({});
  });
  it("rejects malformed text and repeated keys", () => {
    expect(parseAttributes("key")).toBeNull();
    expect(parseAttributes("key=1 key=2")).toBeNull();
    expect(parseAttributes('key="open')).toBeNull();
  });
});

describe("parseReportMarkdown", () => {
  it("splits text and directives in order, with line numbers", () => {
    const { blocks, issues } = parseReportMarkdown("## 摘要\n\n內文\n\n::chart{key=species}\n\n後記\n::table{key=speciesTable limit=5}\n::media{}");
    expect(issues).toEqual([]);
    expect(blocks.map((b) => b.kind)).toEqual(["markdown", "chart", "markdown", "table", "media"]);
    expect(blocks[1]).toMatchObject({ kind: "chart", key: "species", line: 5 });
    expect(blocks[3]).toMatchObject({ kind: "table", limit: 5 });
    expect(blocks[4]).toMatchObject({ kind: "media", species: null, id: null, max: null });
  });

  it("holds markdown inside a note", () => {
    const { blocks, issues } = parseReportMarkdown("::note{type=warn}\n注意\n::chart{key=monthly}\n::end\n結束");
    expect(issues).toEqual([]);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: "note", type: "warn" });
    const inner = (blocks[0] as { blocks: { kind: string }[] }).blocks;
    expect(inner.map((b) => b.kind)).toEqual(["markdown", "chart"]);
  });

  it("leaves directives inside fenced code alone", () => {
    const { blocks, issues } = parseReportMarkdown("```\n::chart{key=species}\n```");
    expect(issues).toEqual([]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.kind).toBe("markdown");
  });

  it("turns a broken directive into an unknown block plus an issue, never throwing", () => {
    const { blocks, issues } = parseReportMarkdown("::chart{key=nope}\n::chart\n::table{key=speciesTable limit=999}\n::wat{a=1}\n::media{max=0}\n::chart{key");
    expect(blocks.filter((b) => b.kind === "unknown")).toHaveLength(5);
    expect(issues.map((i) => i.code)).toEqual(["unknown_chart", "missing_attribute", "bad_attribute", "unknown_directive", "bad_attribute"]);
    // the last line is not a directive at all (no closing brace): plain text
    expect(blocks.at(-1)).toMatchObject({ kind: "markdown" });
  });

  it("sends the species table to ::table, not ::chart", () => {
    const { issues } = parseReportMarkdown("::chart{key=speciesTable}");
    expect(issues[0]).toMatchObject({ code: "unknown_chart" });
    expect(issues[0]!.message).toContain("::table");
  });

  it("reports a note that is never closed, a stray ::end and nested notes", () => {
    expect(parseReportMarkdown("::note{}\ntext").issues.map((i) => i.code)).toEqual(["unclosed_note"]);
    expect(parseReportMarkdown("::end").issues.map((i) => i.code)).toEqual(["stray_end"]);
    expect(parseReportMarkdown("::note{}\n::note{}\n::end").issues.map((i) => i.code)).toContain("bad_attribute");
    expect(parseReportMarkdown("::note{type=loud}\n::end").issues[0]).toMatchObject({ code: "bad_attribute" });
  });

  it("does not accept id together with species, or a bad id", () => {
    expect(parseReportMarkdown('::media{id=m1 species="山羌"}').issues).toHaveLength(1);
    expect(parseReportMarkdown("::media{id=photo7}").issues).toHaveLength(1);
  });

  it("handles Windows line endings and an empty document", () => {
    expect(parseReportMarkdown("a\r\n::chart{key=hourly}\r\nb").blocks.map((b) => b.kind)).toEqual(["markdown", "chart", "markdown"]);
    expect(parseReportMarkdown("")).toEqual({ blocks: [], issues: [] });
  });

  it("refuses a huge document with one error", () => {
    const r = parseReportMarkdown("x".repeat(200_001));
    expect(r.blocks).toEqual([]);
    expect(hasBlockingIssues(r.issues)).toBe(true);
  });

  it("only errors block publishing, an unknown directive is a warning", () => {
    expect(hasBlockingIssues(parseReportMarkdown("::wat{}").issues)).toBe(false);
    expect(hasBlockingIssues(parseReportMarkdown("::chart{key=nope}").issues)).toBe(true);
  });
});

describe("stat expansion", () => {
  it("fills in numbers and leaves unknown keys and inline code as written", () => {
    const out = expandStats("共 :stat{key=deployments} 個點位，`:stat{key=files}` 是語法，:stat{key=oops}", stats);
    expect(out).toBe("共 2 個點位，`:stat{key=files}` 是語法，:stat{key=oops}");
  });
  it("shows the abundance index in the report's metric", () => {
    const rai = expandStats(":stat{key=abundance}", stats, "RAI");
    const oi = expandStats(":stat{key=abundance}", stats, "OI");
    expect(rai).toMatch(/^[\d.]+$/);
    expect(oi).toMatch(/^[\d.]+$/);
    expect(oi).not.toBe(rai);
  });
  it("finds unknown keys for the editor", () => {
    const { blocks } = parseReportMarkdown("第一行\n:stat{key=nope} 和 :stat{key=cameraDays}");
    const issues = findUnknownStats(blocks);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ line: 2, code: "unknown_stat" });
  });
});

describe("references to the report's own media", () => {
  it("warns about a missing id or species", () => {
    const { blocks } = parseReportMarkdown('::media{id=m9}\n::media{species="穿山甲"}\n::media{species="山羌"}');
    const issues = checkReportRefs(blocks, { itemIds: ["m1"], speciesNames: ["山羌"] });
    expect(issues.map((i) => i.code)).toEqual(["unknown_media", "unknown_species"]);
  });
});

describe("buildReportMarkdown", () => {
  it("makes a draft that parses cleanly and holds the chosen charts", () => {
    const md = buildReportMarkdown(buildReportText(stats, "測試專案"), ["overview", "monthly", "speciesTable", "nope"]);
    const { blocks, issues } = parseReportMarkdown(md);
    expect(issues).toEqual([]);
    expect(blocks.filter((b) => b.kind === "chart").map((b) => (b as { key: string }).key)).toEqual(["overview", "monthly"]);
    expect(blocks.some((b) => b.kind === "table")).toBe(true);
    expect(md).toContain("- 山羌"); // "・" lines became a list
  });
});

describe("toPublicStats", () => {
  const pub = toPublicStats(stats);
  const text = JSON.stringify(pub);

  it("never carries coordinates, time zones, serial numbers' ids or database ids", () => {
    for (const secret of ["24.36789", "121.44321", "24.5", "121.5", "Asia/Taipei", "0190aaaa", "sp-uuid-deer", "sp-uuid-boar"]) {
      expect(text).not.toContain(secret);
    }
    expect(pub.deployments.every((d) => d.latitude === null && d.longitude === null && d.timezone === "")).toBe(true);
  });

  it("keeps the numbers the charts need and renames ids consistently", () => {
    expect(pub.summary).toEqual(stats.summary);
    expect(pub.deployments.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(pub.species.map((s) => s.speciesId)).toEqual(stats.species.map((_, i) => `s${i + 1}`));
    expect(pub.species.map((s) => s.name)).toEqual(stats.species.map((s) => s.name));
  });

  it("survives a trip through JSON (dates as strings) and still draws every chart", () => {
    const back = JSON.parse(JSON.stringify(pub));
    const charts = reportCharts(back);
    expect(charts.length).toBeGreaterThan(0);
    expect(charts.every((c) => c.svg.startsWith("<svg"))).toBe(true);
  });
});

describe("buildReportPayload", () => {
  const base = {
    title: "測試報告",
    projectName: "測試專案",
    periodFrom: "2026-07-01",
    periodTo: null,
    metric: "RAI" as const,
    markdown: "## 摘要\n\n::chart{key=species}\n\n::media{id=m1}",
    snapshot: stats,
    items: [
      { speciesName: "山羌", type: "VIDEO" as const, takenAt: D("2026-07-02T10:00:00Z"), hasThumb: true, shareUrl: "https://u.pcloud.link/publink/show?code=abc", sizeBytes: 12345n },
      { speciesName: null, type: "PHOTO" as const, takenAt: "2026-07-03T10:00:00Z", hasThumb: false, shareUrl: "javascript:alert(1)", sizeBytes: 9 },
    ],
    rev: 3,
    publishedAt: D("2026-12-20T00:00:00Z"),
  };

  it("builds a plain-JSON payload with short item ids", () => {
    const p = buildReportPayload(base);
    expect(p).toMatchObject({ v: 1, rev: 3, title: "測試報告", period: { from: "2026-07-01", to: null }, publishedAt: "2026-12-20T00:00:00.000Z" });
    expect(p.items.map((i) => i.id)).toEqual(["m1", "m2"]);
    expect(p.items[0]).toMatchObject({ species: "山羌", sizeBytes: 12345, hasThumb: true, takenAt: "2026-07-02T10:00:00.000Z" });
    expect(() => JSON.stringify(p)).not.toThrow();
  });

  it("only passes https download links", () => {
    const p = buildReportPayload(base);
    expect(p.items[0]!.downloadUrl).toContain("https://u.pcloud.link/");
    expect(p.items[1]!.downloadUrl).toBeNull();
  });

  it("has exactly the whitelisted top-level fields", () => {
    expect(Object.keys(buildReportPayload(base)).sort()).toEqual(["items", "markdown", "metric", "period", "projectName", "publishedAt", "rev", "stats", "title", "v"]);
    expect(Object.keys(buildReportPayload(base).items[0]!).sort()).toEqual(["downloadUrl", "hasThumb", "id", "sizeBytes", "species", "takenAt", "type"]);
  });

  it("refuses to publish markdown with errors, listing them", () => {
    try {
      buildReportPayload({ ...base, markdown: "::chart{key=nope}" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ReportPayloadError);
      expect((e as ReportPayloadError).issues[0]).toMatchObject({ code: "unknown_chart" });
    }
  });

  it("publishes with warnings (a media reference that matches nothing)", () => {
    const md = "::media{id=m7}";
    expect(validateReportMarkdown(md, base.items).issues[0]).toMatchObject({ severity: "warning", code: "unknown_media" });
    expect(() => buildReportPayload({ ...base, markdown: md })).not.toThrow();
  });
});
