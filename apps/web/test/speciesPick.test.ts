import { describe, expect, it } from "vitest";
import type { Species, TaxonHit } from "@/api";
import { alreadyInProject, filterProjectSpecies, matchedAlias, mergeOptions, moveActive } from "@/lib/species/speciesPick";

const sp = (over: Partial<Species>): Species => ({ id: "s", commonName: "山羌", scientificName: "Muntiacus reevesi", rare: false, usageCount: 0, ...over });
const hit = (over: Partial<TaxonHit>): TaxonHit => ({
  id: "h", taicolId: "t1", gbifKey: 1, rank: "Species", scientificName: "Macaca cyclopis", author: null, commonNameZh: "臺灣獼猴", aliases: [],
  className: null, orderName: null, familyName: null, isEndemic: false, protectedLevel: null, iucn: null, matchedOn: "common", ...over,
});

const mine = [
  sp({ id: "a", commonName: "山羌", usageCount: 50 }),
  sp({ id: "b", commonName: "野豬", scientificName: "Sus scrofa", usageCount: 80 }),
  sp({ id: "c", commonName: "水鹿", scientificName: null, usageCount: 5 }),
];

describe("filterProjectSpecies", () => {
  it("with no text lists everything, most used first", () => {
    expect(filterProjectSpecies(mine, "").map((s) => s.id)).toEqual(["b", "a", "c"]);
  });
  it("matches the common or scientific name, 台 and 臺 alike", () => {
    expect(filterProjectSpecies(mine, "sus").map((s) => s.id)).toEqual(["b"]);
    expect(filterProjectSpecies([sp({ id: "t", commonName: "臺灣獼猴" })], "台灣").map((s) => s.id)).toEqual(["t"]);
  });
  it("puts names that start with the text first", () => {
    const rows = [sp({ id: "x", commonName: "小山羌", usageCount: 99 }), sp({ id: "y", commonName: "山羌", usageCount: 1 })];
    expect(filterProjectSpecies(rows, "山羌").map((s) => s.id)).toEqual(["y", "x"]);
  });
});

describe("mergeOptions", () => {
  it("project species first, then list entries the project lacks", () => {
    const opts = mergeOptions("羌", mine, [hit({ taicolId: "t9", commonNameZh: "羌鹿", scientificName: "Cervus x" })]);
    expect(opts.map((o) => o.kind)).toEqual(["project", "catalog"]);
  });
  it("does not offer an entry the project already has (by TaiCOL id or by scientific name)", () => {
    const have = [sp({ id: "a", taicolId: "t1" }), sp({ id: "b", commonName: "野豬", scientificName: "Sus scrofa" })];
    const opts = mergeOptions("x", have, [hit({ taicolId: "t1" }), hit({ taicolId: "t2", scientificName: "SUS SCROFA" }), hit({ taicolId: "t3", scientificName: "Other one" })]);
    expect(opts.filter((o) => o.kind === "catalog").map((o) => (o as { taxon: TaxonHit }).taxon.taicolId)).toEqual(["t3"]);
  });
  it("shows no list entries until something is typed", () => {
    expect(mergeOptions("  ", mine, [hit({})]).every((o) => o.kind === "project")).toBe(true);
  });
  it("alreadyInProject", () => {
    expect(alreadyInProject({ taicolId: "t5", scientificName: "Sus scrofa" }, mine)).toBe(true);
    expect(alreadyInProject({ taicolId: "t5", scientificName: "Nothing" }, mine)).toBe(false);
  });
});

describe("moveActive", () => {
  it("starts at the ends and wraps", () => {
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(2, 1, 3)).toBe(0);
    expect(moveActive(0, -1, 3)).toBe(2);
    expect(moveActive(0, 1, 0)).toBe(-1);
  });
});

describe("matchedAlias", () => {
  it("names the alias only when the match came from it", () => {
    expect(matchedAlias({ aliases: ["山貓", "豹貓"], matchedOn: "alias" }, "豹")).toBe("豹貓");
    expect(matchedAlias({ aliases: ["山貓"], matchedOn: "common" }, "山")).toBeNull();
  });
});
