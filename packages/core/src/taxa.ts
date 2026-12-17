// Species reference list: reading TaiCOL records, deciding which GBIF key is safe to keep, and ranking search results.
// Pure (no network, no database) so the rules can be tested; the import service and the API call into it.

// ---------------------------------------------------------------- TaiCOL

/** The fields of a TaiCOL v2 `taxon` record that the catalog uses. */
export interface TaicolTaxon {
  taxon_id: string;
  taxon_status?: string | null;
  rank: string;
  simple_name: string;
  name_author?: string | null;
  common_name_c?: string | null;
  alternative_name_c?: string | null;
  is_endemic?: boolean | null;
  is_in_taiwan?: boolean | null;
  is_fossil?: boolean | null;
  is_marine?: boolean | null;
  protected?: string | null;
  iucn?: string | null;
  higher_taxa?: Array<{ rank: string; simple_name: string }> | null;
}

export interface CatalogEntry {
  taicolId: string;
  rank: "Species" | "Subspecies";
  scientificName: string;
  author: string | null;
  commonNameZh: string | null;
  aliases: string[];
  className: string | null;
  orderName: string | null;
  familyName: string | null;
  isEndemic: boolean;
  protectedLevel: string | null;
  iucn: string | null;
  searchKey: string;
}

/** The groups the reference list covers: living mammals, birds, reptiles and amphibians of Taiwan. */
export const CATALOG_GROUPS = ["Mammalia", "Aves", "Reptilia", "Amphibia"] as const;

/** Families of whales, dolphins, seals and sea cows. A subspecies record may lack the "marine" flag its species has. */
const MARINE_MAMMAL_FAMILIES = new Set([
  "Balaenidae", "Balaenopteridae", "Eschrichtiidae", "Delphinidae", "Phocoenidae", "Physeteridae", "Kogiidae",
  "Ziphiidae", "Platanistidae", "Iniidae", "Monodontidae", "Otariidae", "Odobenidae", "Phocidae", "Dugongidae", "Trichechidae",
]);

/** A marine mammal: flagged marine (and a mammal), or in one of the marine mammal families. */
export function isMarineMammal(t: Pick<TaicolTaxon, "is_marine" | "higher_taxa">): boolean {
  const at = (rank: string) => t.higher_taxa?.find((h) => h.rank === rank)?.simple_name;
  return (t.is_marine === true && at("Class") === "Mammalia") || MARINE_MAMMAL_FAMILIES.has(at("Family") ?? "");
}

/**
 * What a person would tag: accepted species and subspecies of the covered groups that live in Taiwan today, so no
 * fossils, nothing extinct worldwide (IUCN EX / EW) and no whales or dolphins (marine mammals). Other marine animals
 * stay: sea turtles come ashore to nest and some sea snakes are amphibious. Subspecies matter: the Taiwan leopard cat
 * ("石虎") is a subspecies in TaiCOL.
 */
export function includeTaicolTaxon(t: TaicolTaxon): boolean {
  return (
    (t.rank === "Species" || t.rank === "Subspecies") &&
    (t.taxon_status ?? "accepted") === "accepted" &&
    t.is_in_taiwan === true &&
    t.is_fossil !== true &&
    !isMarineMammal(t) &&
    t.iucn !== "EX" &&
    t.iucn !== "EW"
  );
}

/** Lower case, full-width folded, and variant forms folded (台→臺, 獾→貛): "台灣" finds "臺灣", "鼬獾" finds "鼬貛". */
export function normalizeSearch(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/台/g, "臺").replace(/獾/g, "貛").replace(/\s+/g, " ").trim();
}

/** The text a search looks in: Chinese names, aliases and the scientific name, normalised. Rebuilt on every import. */
export function buildSearchKey(e: { commonNameZh: string | null; aliases: readonly string[]; scientificName: string }): string {
  return [e.commonNameZh, ...e.aliases, e.scientificName].filter(Boolean).map((x) => normalizeSearch(x!)).join("|");
}

/** TaiCOL writes several Chinese names in one string, separated by commas. */
export function splitAliases(raw: string | null | undefined, exclude?: string | null): string[] {
  const seen = new Set<string>(exclude ? [exclude] : []);
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[,，、;；]/)) {
    const name = part.trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

export function toCatalogEntry(t: TaicolTaxon): CatalogEntry {
  const common = t.common_name_c?.trim() || null;
  const aliases = splitAliases(t.alternative_name_c, common);
  const at = (rank: string) => t.higher_taxa?.find((h) => h.rank === rank)?.simple_name ?? null;
  return {
    taicolId: t.taxon_id,
    rank: t.rank as "Species" | "Subspecies",
    scientificName: t.simple_name,
    author: t.name_author?.trim() || null,
    commonNameZh: common,
    aliases,
    className: at("Class"),
    orderName: at("Order"),
    familyName: at("Family"),
    isEndemic: t.is_endemic === true,
    protectedLevel: t.protected?.trim() || null,
    iucn: t.iucn?.trim() || null,
    searchKey: buildSearchKey({ commonNameZh: common, aliases, scientificName: t.simple_name }),
  };
}

// ---------------------------------------------------------------- alien species

/**
 * The alien (non-native) animals camera traps record most often in Taiwan: domestic cat, domestic dog and the
 * white-rumped shama. They get an "外來種" mark like the protection level, and the report lists them apart from the native
 * animals. TaiCOL's own alien flag is not in the catalog, so this short list is the rule; a person can still tick or
 * clear the mark on any species of the project.
 */
const ALIEN_SCIENTIFIC = ["felis catus", "canis familiaris", "canis lupus familiaris", "canis lupus", "copsychus malabaricus"];
const ALIEN_COMMON = ["貓", "家貓", "犬", "家犬", "狗", "家狗", "白腰鵲鴝"];

export function isAlienSpecies(s: { scientificName?: string | null; commonName?: string | null }): boolean {
  const sci = (s.scientificName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (sci && ALIEN_SCIENTIFIC.some((a) => sci === a || sci.startsWith(`${a} `))) return true;
  // Without a scientific name (added by hand) the plain Chinese name decides.
  return !sci && ALIEN_COMMON.includes((s.commonName ?? "").trim());
}

// ---------------------------------------------------------------- GBIF

/** The fields of a GBIF `species/match` answer that the decision uses. */
export interface GbifMatch {
  usageKey?: number | null;
  acceptedUsageKey?: number | null;
  matchType?: string | null;
  status?: string | null;
  rank?: string | null;
  canonicalName?: string | null;
}

/** EXACT: the key of the same name. SYNONYM: GBIF treats it as another name; the key is the accepted one. REVIEW/NONE: no key. */
export type GbifOutcome = "EXACT" | "SYNONYM" | "REVIEW" | "NONE";

/**
 * Which GBIF key is safe to export for this entry.
 * A key is kept only when GBIF found this very name at the same rank. A match to a genus or family ("HIGHERRANK") or a
 * spelling variant ("FUZZY") would label the animal as something else, so it is left empty and listed for a person.
 */
export function decideGbif(entry: Pick<CatalogEntry, "rank" | "scientificName">, m: GbifMatch | null): { gbifKey: number | null; gbifMatch: GbifOutcome } {
  if (!m || !m.usageKey || !m.matchType || m.matchType === "NONE") return { gbifKey: null, gbifMatch: "NONE" };
  const wanted = entry.rank === "Subspecies" ? "SUBSPECIES" : "SPECIES";
  if (m.matchType === "HIGHERRANK" || m.rank !== wanted) return { gbifKey: null, gbifMatch: "NONE" };
  if (m.matchType !== "EXACT") return { gbifKey: null, gbifMatch: "REVIEW" }; // FUZZY: a different spelling
  if (m.canonicalName && m.canonicalName !== entry.scientificName) return { gbifKey: null, gbifMatch: "REVIEW" };
  if (m.status === "ACCEPTED") return { gbifKey: m.usageKey, gbifMatch: "EXACT" };
  if (m.status === "SYNONYM" && m.acceptedUsageKey) return { gbifKey: m.acceptedUsageKey, gbifMatch: "SYNONYM" };
  return { gbifKey: null, gbifMatch: "REVIEW" }; // DOUBTFUL, or a synonym with no accepted name
}

// ---------------------------------------------------------------- identifiers

/** The page a taxon identifier should point to: GBIF is preferred (a global checklist), TaiCOL when GBIF has no match. */
export function taxonIdUrl(t: { gbifKey?: number | null; taicolId?: string | null }): { url: string; source: "gbif" | "taicol" } | null {
  if (t.gbifKey) return { url: `https://www.gbif.org/species/${t.gbifKey}`, source: "gbif" };
  if (t.taicolId) return { url: `https://taicol.tw/taxon/${t.taicolId}`, source: "taicol" };
  return null;
}

/** A GBIF key from what a person pastes: the number, or a gbif.org species link. null when it is neither. */
export function parseGbifKey(input: string): number | null {
  const text = input.trim();
  const m = /^(\d{1,10})$/.exec(text) ?? /gbif\.org\/species\/(\d{1,10})(?:[/?#]|$)/i.exec(text);
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// ---------------------------------------------------------------- search

export interface SearchableTaxon {
  commonNameZh: string | null;
  aliases: string[];
  scientificName: string;
  rank: string;
}
export type MatchedOn = "common" | "alias" | "scientific";

/**
 * Order search results. An exact name beats a prefix, a prefix beats "contains"; a main Chinese name or the scientific
 * name beats an alias (aliases are shared between species: "石虎" is also an alias of a fish). Ties: species before
 * subspecies, then the shorter name.
 */
export function rankTaxa<T extends SearchableTaxon>(query: string, rows: readonly T[], limit = 20): Array<T & { matchedOn: MatchedOn; score: number }> {
  const q = normalizeSearch(query);
  if (!q) return [];
  const scored: Array<T & { matchedOn: MatchedOn; score: number }> = [];
  for (const row of rows) {
    const common = row.commonNameZh ? normalizeSearch(row.commonNameZh) : "";
    const sci = normalizeSearch(row.scientificName);
    let best = 0;
    let on: MatchedOn = "common";
    const take = (score: number, via: MatchedOn) => {
      if (score > best) {
        best = score;
        on = via;
      }
    };
    if (common === q) take(100, "common");
    else if (common.startsWith(q)) take(80, "common");
    else if (common.includes(q)) take(45, "common");
    if (sci === q) take(100, "scientific");
    else if (sci.startsWith(q)) take(80, "scientific");
    else if (sci.split(" ").some((w) => w.startsWith(q))) take(60, "scientific");
    else if (sci.includes(q)) take(40, "scientific");
    for (const a of row.aliases) {
      const alias = normalizeSearch(a);
      if (alias === q) take(70, "alias");
      else if (alias.startsWith(q)) take(55, "alias");
      else if (alias.includes(q)) take(30, "alias");
    }
    if (best > 0) scored.push({ ...row, matchedOn: on, score: best });
  }
  const len = (r: SearchableTaxon) => (r.commonNameZh ?? r.scientificName).length;
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(a.rank === "Subspecies") - Number(b.rank === "Subspecies") ||
      len(a) - len(b) ||
      a.scientificName.localeCompare(b.scientificName),
  );
  return scored.slice(0, limit);
}
