// Species reference list maintenance (system settings, system administrators only).
import { json, request } from "./client";

export interface CatalogRow {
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
  gbifKey: number | null;
  /** Names of the projects that have this entry in their species list. */
  projects: string[];
}

export type CatalogSource = "online" | "bundled";

export interface CatalogHistoryEntry {
  at: string;
  /** null = the command line */
  by: string | null;
  source: CatalogSource | "cli";
  version: string;
  total: number;
  changes: Record<string, number>;
}

export interface CatalogOverview {
  version: string | null;
  importedAt: string | null;
  items: CatalogRow[];
  history: CatalogHistoryEntry[];
}

export type CatalogChangeKind =
  | "LEVEL_CHANGED"
  | "NEW_PROTECTED"
  | "ADDED"
  | "REMOVED"
  | "KEPT_IN_USE"
  | "NAME_CHANGED"
  | "COMMON_CHANGED"
  | "IUCN_CHANGED"
  | "GBIF_CHANGED";

export interface CatalogChangeRow {
  kind: CatalogChangeKind;
  taicolId: string;
  scientificName: string;
  commonNameZh: string | null;
  from: string | null;
  to: string | null;
  projectsUsing: number;
}

export interface CatalogUpdate {
  id: string;
  source: CatalogSource;
  status: "running" | "ready" | "applying" | "failed";
  progress: { done: number; total: number };
  error: string | null;
  version: string | null;
  changes: CatalogChangeRow[];
  gbifFailed: number;
}

export const taxaAdminApi = {
  catalog: () => request<CatalogOverview>("/api/admin/taxa"),
  catalogUpdate: () => request<{ update: CatalogUpdate | null }>("/api/admin/taxa/update"),
  startCatalogUpdate: (source: CatalogSource) => request<{ update: CatalogUpdate }>("/api/admin/taxa/update", json("POST", { source })),
  applyCatalogUpdate: (id: string) => request<{ version: string }>(`/api/admin/taxa/update/${id}/apply`, json("POST")),
  discardCatalogUpdate: (id: string) => request<{ ok: true }>(`/api/admin/taxa/update/${id}`, json("DELETE")),
};
