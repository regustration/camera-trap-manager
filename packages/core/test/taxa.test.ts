import { describe, expect, it } from "vitest";
import { type TaicolTaxon, decideGbif, includeTaicolTaxon, normalizeSearch, rankTaxa, splitAliases, toCatalogEntry } from "../src/taxa.ts";

const taxon = (over: Partial<TaicolTaxon> = {}): TaicolTaxon => ({
  taxon_id: "t0096460",
  taxon_status: "accepted",
  rank: "Species",
  simple_name: "Muntiacus reevesi",
  name_author: "(Ogilby, 1839)",
  common_name_c: "山羌",
  alternative_name_c: "羌仔,山羌仔",
  is_endemic: false,
  is_in_taiwan: true,
  is_fossil: false,
  is_marine: false,
  protected: null,
  iucn: "LC",
  higher_taxa: [
    { rank: "Species", simple_name: "Muntiacus reevesi" },
    { rank: "Family", simple_name: "Cervidae" },
    { rank: "Order", simple_name: "Artiodactyla" },
    { rank: "Class", simple_name: "Mammalia" },
  ],
  ...over,
});

describe("includeTaicolTaxon", () => {
  it("keeps accepted species and subspecies in Taiwan; marine reptiles stay (sea turtles nest on beaches)", () => {
    expect(includeTaicolTaxon(taxon())).toBe(true);
    expect(includeTaicolTaxon(taxon({ rank: "Subspecies" }))).toBe(true);
    const turtle = { is_marine: true, higher_taxa: [{ rank: "Class", simple_name: "Reptilia" }] };
    expect(includeTaicolTaxon(taxon(turtle))).toBe(true);
  });
  it("drops whales and dolphins (marine mammals), genera, fossils, extinct, not-in-Taiwan and deleted records", () => {
    expect(includeTaicolTaxon(taxon({ is_marine: true }))).toBe(false); // the fixture is a mammal
    expect(includeTaicolTaxon(taxon({ is_marine: false }))).toBe(true); // a land mammal is fine
    // a subspecies record without the marine flag is still a whale, by its family
    const brydes = { is_marine: null, higher_taxa: [{ rank: "Class", simple_name: "Mammalia" }, { rank: "Family", simple_name: "Balaenopteridae" }] };
    expect(includeTaicolTaxon(taxon({ rank: "Subspecies", ...brydes }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ rank: "Genus" }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ is_fossil: true }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ iucn: "EX" }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ iucn: "EW" }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ iucn: "CR" }))).toBe(true); // endangered is still living
    expect(includeTaicolTaxon(taxon({ is_in_taiwan: false }))).toBe(false);
    expect(includeTaicolTaxon(taxon({ taxon_status: "deleted" }))).toBe(false);
  });
});

describe("toCatalogEntry", () => {
  it("maps names, aliases and the higher taxa", () => {
    const e = toCatalogEntry(taxon());
    expect(e).toMatchObject({
      taicolId: "t0096460",
      scientificName: "Muntiacus reevesi",
      commonNameZh: "山羌",
      aliases: ["羌仔", "山羌仔"],
      className: "Mammalia",
      orderName: "Artiodactyla",
      familyName: "Cervidae",
      iucn: "LC",
    });
    expect(e.searchKey).toBe("山羌|羌仔|山羌仔|muntiacus reevesi");
  });
  it("copes with missing optional fields", () => {
    const e = toCatalogEntry(taxon({ common_name_c: null, alternative_name_c: null, higher_taxa: null, protected: " II " }));
    expect(e).toMatchObject({ commonNameZh: null, aliases: [], className: null, protectedLevel: "II" });
  });
});

describe("splitAliases", () => {
  it("splits on several separators, drops blanks, repeats and the main name", () => {
    expect(splitAliases("豹貓, 山貓，豹貓、 ,石虎", "石虎")).toEqual(["豹貓", "山貓"]);
    expect(splitAliases(null)).toEqual([]);
  });
});

describe("normalizeSearch", () => {
  it("treats 台 and 臺 alike and ignores case and width", () => {
    expect(normalizeSearch(" 台灣 Ｍacaca ")).toBe("臺灣 macaca");
    expect(normalizeSearch("鼬獾")).toBe("鼬貛"); // TaiCOL writes 貛
  });
});

describe("decideGbif", () => {
  const sp = { rank: "Species" as const, scientificName: "Muntiacus reevesi" };
  const exact = { usageKey: 2440946, matchType: "EXACT", status: "ACCEPTED", rank: "SPECIES", canonicalName: "Muntiacus reevesi" };
  it("keeps the key of an exact, accepted match at the same rank", () => {
    expect(decideGbif(sp, exact)).toEqual({ gbifKey: 2440946, gbifMatch: "EXACT" });
  });
  it("uses the accepted key when GBIF calls the name a synonym", () => {
    expect(decideGbif(sp, { ...exact, status: "SYNONYM", acceptedUsageKey: 99 })).toEqual({ gbifKey: 99, gbifMatch: "SYNONYM" });
    expect(decideGbif(sp, { ...exact, status: "SYNONYM" })).toEqual({ gbifKey: null, gbifMatch: "REVIEW" });
  });
  it("never keeps a key for a match to a higher rank", () => {
    expect(decideGbif(sp, { usageKey: 1, matchType: "HIGHERRANK", rank: "GENUS", status: "ACCEPTED" })).toEqual({ gbifKey: null, gbifMatch: "NONE" });
  });
  it("leaves spelling variants and doubtful names for a person", () => {
    expect(decideGbif(sp, { ...exact, matchType: "FUZZY", canonicalName: "Muntiacus reevesii" })).toEqual({ gbifKey: null, gbifMatch: "REVIEW" });
    expect(decideGbif(sp, { ...exact, status: "DOUBTFUL" })).toEqual({ gbifKey: null, gbifMatch: "REVIEW" });
    expect(decideGbif(sp, { ...exact, canonicalName: "Something else" })).toEqual({ gbifKey: null, gbifMatch: "REVIEW" });
  });
  it("a subspecies needs a subspecies key, not its species", () => {
    const sub = { rank: "Subspecies" as const, scientificName: "Prionailurus bengalensis euptilurus" };
    expect(decideGbif(sub, { ...exact, rank: "SPECIES", canonicalName: sub.scientificName })).toEqual({ gbifKey: null, gbifMatch: "NONE" });
    expect(decideGbif(sub, { ...exact, usageKey: 6164519, rank: "SUBSPECIES", canonicalName: sub.scientificName })).toEqual({ gbifKey: 6164519, gbifMatch: "EXACT" });
  });
  it("no answer, no key", () => {
    expect(decideGbif(sp, null)).toEqual({ gbifKey: null, gbifMatch: "NONE" });
    expect(decideGbif(sp, { matchType: "NONE" })).toEqual({ gbifKey: null, gbifMatch: "NONE" });
  });
});

describe("rankTaxa", () => {
  const rows = [
    { commonNameZh: "豹貓", aliases: ["山貓"], scientificName: "Prionailurus bengalensis", rank: "Species" },
    { commonNameZh: "石虎", aliases: ["山貓", "豹貓"], scientificName: "Prionailurus bengalensis euptilurus", rank: "Subspecies" },
    { commonNameZh: "達摩毒鮋", aliases: ["石頭魚", "石虎"], scientificName: "Erosa erosa", rank: "Species" },
    { commonNameZh: "臺灣獼猴", aliases: [], scientificName: "Macaca cyclopis", rank: "Species" },
    { commonNameZh: "山羌", aliases: [], scientificName: "Muntiacus reevesi", rank: "Species" },
  ];
  it("puts an exact main name before an alias of another animal", () => {
    const r = rankTaxa("石虎", rows);
    expect(r[0]).toMatchObject({ commonNameZh: "石虎", matchedOn: "common" });
    expect(r[1]).toMatchObject({ commonNameZh: "達摩毒鮋", matchedOn: "alias" });
  });
  it("finds 臺灣 by typing 台灣, and by scientific name in any case", () => {
    expect(rankTaxa("台灣", rows).map((r) => r.commonNameZh)).toEqual(["臺灣獼猴"]);
    expect(rankTaxa("MACACA", rows)[0]?.commonNameZh).toBe("臺灣獼猴");
    expect(rankTaxa("reevesi", rows)[0]?.commonNameZh).toBe("山羌"); // the species epithet alone
  });
  it("lists a species before its subspecies when both match equally", () => {
    const r = rankTaxa("prionailurus", rows);
    expect(r.map((x) => x.rank)).toEqual(["Species", "Subspecies"]);
  });
  it("returns nothing for an empty or unmatched query and respects the limit", () => {
    expect(rankTaxa("  ", rows)).toEqual([]);
    expect(rankTaxa("zzz", rows)).toEqual([]);
    expect(rankTaxa("山", rows, 1)).toHaveLength(1);
  });
});

describe("taxonIdUrl / parseGbifKey", () => {
  it("prefers GBIF, falls back to TaiCOL, and gives nothing without either", async () => {
    const { taxonIdUrl } = await import("../src/taxa.ts");
    expect(taxonIdUrl({ gbifKey: 2440946, taicolId: "t1" })).toEqual({ url: "https://www.gbif.org/species/2440946", source: "gbif" });
    expect(taxonIdUrl({ gbifKey: null, taicolId: "t0096460" })).toEqual({ url: "https://taicol.tw/taxon/t0096460", source: "taicol" });
    expect(taxonIdUrl({})).toBeNull();
  });
  it("reads a key from a number or a gbif.org link, and nothing else", async () => {
    const { parseGbifKey } = await import("../src/taxa.ts");
    expect(parseGbifKey(" 6163899 ")).toBe(6163899);
    expect(parseGbifKey("https://www.gbif.org/species/6163899")).toBe(6163899);
    expect(parseGbifKey("https://www.gbif.org/species/6163899/verbatim")).toBe(6163899);
    expect(parseGbifKey("https://example.com/species/123")).toBeNull();
    expect(parseGbifKey("12ab")).toBeNull();
    expect(parseGbifKey("0")).toBeNull();
    expect(parseGbifKey("")).toBeNull();
  });
});

describe("isAlienSpecies", () => {
  it("marks the domestic cat, dog and white-rumped shama by scientific name", async () => {
    const { isAlienSpecies } = await import("../src/taxa.ts");
    expect(isAlienSpecies({ scientificName: "Felis catus" })).toBe(true);
    expect(isAlienSpecies({ scientificName: "Canis lupus familiaris" })).toBe(true);
    expect(isAlienSpecies({ scientificName: "Copsychus malabaricus" })).toBe(true);
    expect(isAlienSpecies({ scientificName: "Prionailurus bengalensis euptilurus", commonName: "貓" })).toBe(false); // the scientific name wins
  });
  it("falls back to the plain Chinese name when there is no scientific name", async () => {
    const { isAlienSpecies } = await import("../src/taxa.ts");
    expect(isAlienSpecies({ commonName: "貓" })).toBe(true);
    expect(isAlienSpecies({ commonName: "白腰鵲鴝", scientificName: "" })).toBe(true);
    expect(isAlienSpecies({ commonName: "山羌" })).toBe(false);
  });
});
