import { json, request } from "./client";

export interface Species {
  id: string;
  commonName: string;
  scientificName: string | null;
  /** Hint only: tagging it suggests keeping a backup of the video. */
  rare: boolean;
  /** Alien (non-native) species: marked like a protection level, listed apart from the natives in the statistics. */
  alien?: boolean;
  /** Set when it was added from the reference list: its TaiCOL id and the GBIF key it will be exported with. */
  taicolId?: string | null;
  gbifKey?: number | null;
  /** Taiwan wildlife protection level (I, II, III) from the reference list; only for species linked to it. */
  protectedLevel?: string | null;
  usageCount: number;
}

/** One entry of the species reference list (TaiCOL), as the search returns it. */
export interface TaxonHit {
  id: string;
  taicolId: string;
  gbifKey: number | null;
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
  /** One of the alien species cameras record most (cat, dog, white-rumped shama). */
  isAlien?: boolean;
  iucn: string | null;
  matchedOn: "common" | "alias" | "scientific";
}

/** A GBIF name a person can pick as a species' key. */
export interface GbifCandidate {
  key: number;
  scientificName: string;
  rank: string | null;
  status: string | null;
  family: string | null;
}

export const speciesApi = {
  species: (projectId: string) => request<Species[]>(`/api/projects/${projectId}/species`),
  addSpecies: (projectId: string, commonName: string, scientificName?: string | null, rare = false, alien?: boolean) =>
    request<Species>(`/api/projects/${projectId}/species`, json("POST", { commonName, scientificName: scientificName || null, rare, ...(alien === undefined ? {} : { alien }) })),
  taxaSearch: (q: string, limit = 10, signal?: AbortSignal) =>
    request<{ items: TaxonHit[] }>(`/api/taxa/search?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  taxaInfo: () => request<{ count: number; sourceVersion: string | null; importedAt: string | null }>("/api/taxa/info"),
  addSpeciesFromCatalog: (projectId: string, taicolId: string, rare = false) =>
    request<Species>(`/api/projects/${projectId}/species/from-catalog`, json("POST", { taicolId, rare })),
  linkSpecies: (id: string, taicolId: string) =>
    request<Species & { scientificNameChanged: boolean }>(`/api/species/${id}/link-catalog`, json("POST", { taicolId })),
  unlinkSpecies: (id: string) => request<Species>(`/api/species/${id}/link-catalog`, json("DELETE")),
  linkSpeciesExact: (projectId: string) =>
    request<{ linked: Array<{ id: string; commonName: string; scientificName: string }>; skipped: number }>(
      `/api/projects/${projectId}/species/link-exact`,
      json("POST", {}),
    ),
  gbifCandidates: (name: string) =>
    request<{ items: GbifCandidate[] }>(`/api/gbif/candidates?name=${encodeURIComponent(name)}`),
  setGbifKey: (id: string, gbifKey: number | string | null) =>
    request<Species & { checked: { name: string | null; rank: string | null; status: string | null; followedSynonym: boolean } | null }>(
      `/api/species/${id}/gbif-key`,
      json("PUT", { gbifKey }),
    ),
  updateSpecies: (id: string, commonName: string, scientificName?: string | null, rare?: boolean, alien?: boolean) =>
    request<{ ok: true }>(`/api/species/${id}`, json("PATCH", { commonName, scientificName: scientificName || null, ...(rare === undefined ? {} : { rare }), ...(alien === undefined ? {} : { alien }) })),
  deleteSpecies: (id: string) => request<{ ok: true }>(`/api/species/${id}`, json("DELETE")),
};
