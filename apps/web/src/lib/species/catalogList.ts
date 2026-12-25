// The species list as the system settings screen shows it: filtering, counts and labels.
import { normalizeSearch, rankTaxa } from "@ctm/core/taxa";
import type { CatalogChangeKind, CatalogRow } from "@/api/taxa-admin";

export const CLASS_LABEL: Record<string, string> = { Mammalia: "哺乳類", Aves: "鳥類", Reptilia: "爬蟲類", Amphibia: "兩棲類" };
export const LEVELS = ["I", "II", "III"] as const;

export const CHANGE_LABEL: Record<CatalogChangeKind, string> = {
  LEVEL_CHANGED: "保育等級",
  NEW_PROTECTED: "新增保育類",
  ADDED: "新增",
  REMOVED: "移除",
  KEPT_IN_USE: "停列但使用中",
  NAME_CHANGED: "學名",
  COMMON_CHANGED: "中文名",
  IUCN_CHANGED: "IUCN",
  GBIF_CHANGED: "GBIF key",
};

export interface CatalogFilter {
  q: string;
  className: string;
  /** "" all, "any" every protected one, "none" not protected, or a level */
  level: string;
  endemic: boolean;
  noGbif: boolean;
  inUse: boolean;
}

export const emptyFilter = (): CatalogFilter => ({ q: "", className: "", level: "", endemic: false, noGbif: false, inUse: false });

const levelMatches = (want: string, level: string | null) =>
  !want || (want === "any" ? !!level : want === "none" ? !level : level === want);

export function filterCatalog(items: readonly CatalogRow[], f: CatalogFilter): CatalogRow[] {
  const rows = items.filter(
    (t) =>
      (!f.className || t.className === f.className) &&
      levelMatches(f.level, t.protectedLevel) &&
      (!f.endemic || t.isEndemic) &&
      (!f.noGbif || t.gbifKey === null) &&
      (!f.inUse || t.projects.length > 0),
  );
  // while searching, the best match comes first; otherwise the server's order (class, scientific name)
  return normalizeSearch(f.q) ? rankTaxa(f.q, rows, rows.length) : rows;
}

/** More than a year since the list was written: time to check it against the official notice. */
export function isStale(importedAt: string | null, now = new Date()): boolean {
  if (!importedAt) return false;
  const limit = new Date(importedAt);
  limit.setFullYear(limit.getFullYear() + 1);
  return now > limit;
}

/** CSV that spreadsheet programs open as UTF-8. A leading = + - @ would be read as a formula, so it is quoted away. */
export function toCsvText(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  return "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

export function saveCsv(filename: string, header: string[], rows: Array<Array<string | number | null | undefined>>) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toCsvText(header, rows)], { type: "text/csv;charset=utf-8" }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
