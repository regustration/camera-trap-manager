// Picking files for import: keep what the server accepts, order them like the camera shot them.
export const IMPORTABLE = /\.(mp4|mov|avi|jpe?g)$/i;

export interface Picked {
  file: File;
  /** Where it came from when a whole folder was chosen (DCIM/100BUSHNELL/…); shown for context only. */
  where: string;
}

export interface PickResult {
  accepted: Picked[];
  /** Everything else in the pick (thumbnails, text files, …) and exact repeats. */
  skipped: number;
}

/**
 * `existing` = files already in the list. Same name + size + modified time counts as the same file
 * (picking the same card twice), so it is skipped here rather than uploaded and then reported as a duplicate.
 */
export function pickFiles(files: Iterable<File>, existing: readonly Picked[] = []): PickResult {
  const key = (f: File) => `${f.name}\u0000${f.size}\u0000${f.lastModified}`;
  const seen = new Set(existing.map((p) => key(p.file)));
  const accepted: Picked[] = [];
  let skipped = 0;
  for (const f of files) {
    if (!IMPORTABLE.test(f.name) || f.size === 0 || seen.has(key(f))) {
      skipped++;
      continue;
    }
    seen.add(key(f));
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
    accepted.push({ file: f, where: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "" });
  }
  return { accepted, skipped };
}

/** Oldest first, so a stopped upload leaves a contiguous run of the card behind. */
export const byShotOrder = (a: Picked, b: Picked) =>
  a.file.lastModified - b.file.lastModified || a.file.name.localeCompare(b.file.name);

/** "1:05", "12:30:07" — remaining time shown while uploading. */
export function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export type UploadState = "waiting" | "uploading" | "imported" | "duplicate" | "failed" | "cancelled";

export interface UploadOutcome {
  /** Files the server has: imported now, or already there from an earlier import (duplicate). They are kept and never sent again. */
  stored: number;
  /** Files that did not arrive: failed or cancelled (or never started). Only these are worth sending again. */
  missing: number;
  failed: number;
  cancelled: number;
}

/** What survived an import that stopped early or had failures, so the page can say which part is already uploaded. */
export function uploadOutcome(states: readonly UploadState[]): UploadOutcome {
  const n = (...s: UploadState[]) => states.filter((x) => s.includes(x)).length;
  return {
    stored: n("imported", "duplicate"),
    missing: n("failed", "cancelled", "waiting", "uploading"),
    failed: n("failed"),
    cancelled: n("cancelled", "waiting", "uploading"),
  };
}
