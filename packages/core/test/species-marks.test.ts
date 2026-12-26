import { describe, expect, it } from "vitest";
import {
  buildReportMarkdown,
  buildReportSections,
  bySpeciesGroup,
  computeStats,
  orderBlocks,
  reportSectionBlocks,
  speciesBadges,
  speciesChartSvg,
  speciesGroup,
  speciesTableRows,
  toPublicStats,
} from "../src/index.ts";

const at = (h: number) => new Date(Date.UTC(2026, 0, 5, h));
const stats = computeStats({
  deployments: [{ id: "d1", cameraName: "C1", locationName: null, latitude: null, longitude: null, timezone: "Asia/Taipei", start: at(0), end: new Date("2026-02-05T00:00:00Z"), firstMedia: null, lastMedia: null, files: 2 }],
  events: ["pangolin", "eagle", "cat"].map((speciesId, i) => ({ deploymentId: "d1", startAt: at(i * 3), endAt: at(i * 3), observations: [{ type: "animal", speciesId, count: 1 }] })),
  species: new Map([
    ["pangolin", { name: "穿山甲", scientificName: null, group: "mammal" as const, protectedLevel: "II" as const }],
    ["eagle", { name: "大冠鷲", scientificName: null, group: "bird" as const, protectedLevel: "II" as const }],
    ["cat", { name: "貓", scientificName: null, group: "mammal" as const, alien: true }],
  ]),
  now: new Date("2026-03-01T00:00:00Z"),
});

describe("species marks", () => {
  it("sorts classes into three groups", () => {
    expect([speciesGroup("Mammalia"), speciesGroup("Aves"), speciesGroup("Reptilia"), speciesGroup(null)]).toEqual(["mammal", "bird", "other", "other"]);
    expect(bySpeciesGroup(stats.species).map((g) => [g.label, g.rows.length])).toEqual([["哺乳類", 2], ["鳥類", 1]]);
    // statistics saved before the class was recorded stay one list
    expect(bySpeciesGroup([{ alien: true }, {}])).toEqual([{ label: null, rows: [{ alien: true }, {}] }]);
  });
  it("badges conservation level and alien species, in the public payload and the charts too", () => {
    expect(speciesBadges({ protectedLevel: "I", alien: true }).map((b) => b.text)).toEqual(["I", "外"]);
    const pub = toPublicStats(stats);
    expect(pub.species.find((s) => s.name === "穿山甲")).toMatchObject({ group: "mammal", protectedLevel: "II" });
    expect(speciesTableRows(pub).find((r) => r.name === "貓")).toMatchObject({ group: "mammal", alien: true });
    const svg = speciesChartSvg(pub);
    for (const text of [">哺乳類<", ">鳥類<", ">II<", ">外<"]) expect(svg).toContain(text);
    expect(svg.indexOf(">哺乳類<")).toBeLessThan(svg.indexOf(">鳥類<"));
  });
  it("writes topic paragraphs only for what the statistics can say", () => {
    const keys = buildReportSections(stats).map((s) => s.key);
    expect(keys).toEqual(["protected", "composition", "alien", "advice", "quality"]);
    expect(buildReportSections(stats)[0]!.text).toMatch(/^### 重點紀錄（保育類）\n\n・/);
  });
});

describe("report blocks", () => {
  it("keeps the person's order and drops hidden blocks", () => {
    const layout = { order: ["monthly", "text", "media"], hidden: ["media"] };
    expect(reportSectionBlocks("摘要", ["monthly", "species"], layout).map((b) => b.key)).toEqual(["monthly", "text", "species"]);
    expect(buildReportMarkdown("摘要", [], layout)).not.toContain("::media");
  });
  it("puts a block the order does not know after the one before it", () => {
    expect(orderBlocks(["text", "species", "media"], ["media", "text"])).toEqual(["media", "text", "species"]);
    expect(orderBlocks(["text", "species", "media"], ["species", "media"])).toEqual(["text", "species", "media"]);
  });
});
