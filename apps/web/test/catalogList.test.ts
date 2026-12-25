import { describe, expect, it } from "vitest";
import type { CatalogRow } from "../src/api/taxa-admin";
import { emptyFilter, filterCatalog, isStale, toCsvText } from "../src/lib/species/catalogList";

const row = (over: Partial<CatalogRow>): CatalogRow => ({
  taicolId: "t",
  rank: "Species",
  scientificName: "Muntiacus reevesi",
  author: null,
  commonNameZh: "山羌",
  aliases: [],
  className: "Mammalia",
  orderName: null,
  familyName: null,
  isEndemic: false,
  protectedLevel: null,
  iucn: null,
  gbifKey: 1,
  projects: [],
  ...over,
});
const items = [
  row({}),
  row({ taicolId: "cat", commonNameZh: "石虎", scientificName: "Prionailurus bengalensis", protectedLevel: "I", projects: ["A"] }),
  row({ taicolId: "bird", commonNameZh: "藍腹鷴", scientificName: "Lophura swinhoii", className: "Aves", protectedLevel: "II", isEndemic: true, gbifKey: null }),
];
const ids = (over: Partial<ReturnType<typeof emptyFilter>>) => filterCatalog(items, { ...emptyFilter(), ...over }).map((r) => r.taicolId);

describe("species list filters", () => {
  it("filters by class, level, endemic, missing GBIF key and use", () => {
    expect(ids({})).toEqual(["t", "cat", "bird"]);
    expect(ids({ className: "Aves" })).toEqual(["bird"]);
    expect(ids({ level: "any" })).toEqual(["cat", "bird"]);
    expect(ids({ level: "none" })).toEqual(["t"]);
    expect(ids({ level: "I" })).toEqual(["cat"]);
    expect(ids({ endemic: true, noGbif: true })).toEqual(["bird"]);
    expect(ids({ inUse: true })).toEqual(["cat"]);
  });
  it("searches names together with the filters", () => {
    expect(ids({ q: "石虎" })).toEqual(["cat"]);
    expect(ids({ q: "lophura", className: "Mammalia" })).toEqual([]);
  });
  it("calls the list stale after a year", () => {
    expect(isStale("2025-12-01T00:00:00Z", new Date("2026-12-02T00:00:00Z"))).toBe(true);
    expect(isStale("2026-01-01T00:00:00Z", new Date("2026-12-02T00:00:00Z"))).toBe(false);
    expect(isStale(null)).toBe(false);
  });
  it("writes CSV without letting a cell turn into a formula", () => {
    expect(toCsvText(["a"], [['=1+"2"']])).toBe('\uFEFF"a"\r\n"\'=1+""2"""');
  });
});
