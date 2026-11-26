// What the species picker lists while you type: the project's own species first, then entries of the reference list
// that the project does not have yet. Pure, so the ordering and the de-duplication can be tested.
import type { Species, TaxonHit } from "./api";

export type PickOption = { kind: "project"; species: Species } | { kind: "catalog"; taxon: TaxonHit };

/** Lower case, full-width folded, 台→臺 and 獾→貛 (same rule as the server's search). */
export const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/台/g, "臺").replace(/獾/g, "貛").replace(/\s+/g, " ").trim();

/** The project's species that match the text. No text: all of them, most used first. */
export function filterProjectSpecies(species: readonly Species[], query: string, limit = 8): Species[] {
  const q = normalize(query);
  const rows = q
    ? species.filter((s) => normalize(s.commonName).includes(q) || normalize(s.scientificName ?? "").includes(q))
    : [...species];
  // a name that starts with the text comes first, then the most used
  const starts = (s: Species) => (q && normalize(s.commonName).startsWith(q) ? 0 : 1);
  return rows.sort((a, b) => starts(a) - starts(b) || b.usageCount - a.usageCount || a.commonName.localeCompare(b.commonName)).slice(0, limit);
}

/** A list entry the project already has (same TaiCOL id, or the same scientific name added by hand) is not offered again. */
export function alreadyInProject(taxon: Pick<TaxonHit, "taicolId" | "scientificName">, species: readonly Species[]): boolean {
  const sci = normalize(taxon.scientificName);
  return species.some((s) => s.taicolId === taxon.taicolId || (s.scientificName && normalize(s.scientificName) === sci));
}

export function mergeOptions(query: string, species: readonly Species[], hits: readonly TaxonHit[]): PickOption[] {
  const mine: PickOption[] = filterProjectSpecies(species, query).map((s) => ({ kind: "project", species: s }));
  const fresh: PickOption[] = query.trim()
    ? hits.filter((h) => !alreadyInProject(h, species)).map((taxon) => ({ kind: "catalog", taxon }))
    : [];
  return [...mine, ...fresh];
}

/** Move the highlighted row, wrapping at both ends. -1 = nothing highlighted yet. */
export function moveActive(current: number, delta: 1 | -1, length: number): number {
  if (length <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : length - 1;
  return (current + delta + length) % length;
}

/** The alias that made an entry match, for "別名：…" next to the name. null when it matched on its own names. */
export function matchedAlias(taxon: Pick<TaxonHit, "aliases" | "matchedOn">, query: string): string | null {
  if (taxon.matchedOn !== "alias") return null;
  const q = normalize(query);
  return taxon.aliases.find((a) => normalize(a).includes(q)) ?? null;
}
