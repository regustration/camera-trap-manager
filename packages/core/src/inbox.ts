// Inbox rules that need no disk or database: which files count, which project/batch a path belongs to,
// and when a file that is still being copied has settled. See docs/inbox-design.md.
import { basename } from "node:path";

/** Files the app imports. */
export const ALLOWED_FILE = /\.(mp4|mov|avi|jpe?g)$/i;

/** A file name from a browser or a folder listing, reduced to a plain base name (never a path). */
export function safeName(raw: string): string | null {
  const name = basename(raw.replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "").trim();
  if (!name || name.startsWith(".") || name.length > 200) return null;
  return name;
}

/** Name of the folder the program creates for files it will not import. The scanner never looks inside. */
export const QUARANTINE_DIR = "_quarantine";

const TEMP_SUFFIX = /\.(part|tmp|crdownload)$/i;
const JUNK_NAMES = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

export type IgnoreReason = "hidden" | "temporary" | "junk" | "empty" | "unsupported";

/** Why a file in the inbox is skipped, or null if it should be imported. Order matters: the first match is reported. */
export function ignoreReason(name: string, sizeBytes: number): IgnoreReason | null {
  const lower = name.toLowerCase();
  if (name.startsWith(".")) return "hidden";
  if (TEMP_SUFFIX.test(name)) return "temporary";
  if (JUNK_NAMES.has(lower)) return "junk";
  if (!ALLOWED_FILE.test(name)) return "unsupported";
  if (sizeBytes <= 0) return "empty";
  return null;
}

/** Unicode NFC and no leading/trailing spaces: folder names typed on different systems compare equal. */
export function normalizeName(s: string): string {
  return s.normalize("NFC").trim();
}

export interface InboxLocation {
  /** First-level folder name as it appears on disk (not yet matched to a project). */
  projectKey: string;
  /** Second-level folder = one batch (one SD card). null = files lying directly in the project folder. */
  folder: string | null;
}

/**
 * `relPath` is relative to the inbox root, separated by `/`.
 *   <project>/<folder>/anything/deeper/file.mp4  -> { projectKey: project, folder }
 *   <project>/file.mp4                           -> { projectKey: project, folder: null }
 * Returns null for a file directly in the root (no project), for anything under `_quarantine`, and for paths with a
 * hidden folder anywhere (".Trashes", ".thumbnails", ...).
 */
export function parseInboxPath(relPath: string): InboxLocation | null {
  const parts = relPath.split("/").filter((p) => p !== "");
  if (parts.length < 2) return null;
  const dirs = parts.slice(0, -1);
  if (dirs[0] === QUARANTINE_DIR) return null;
  if (dirs.some((d) => d.startsWith("."))) return null;
  return { projectKey: normalizeName(dirs[0]!), folder: dirs.length >= 2 ? normalizeName(dirs[1]!) : null };
}

export type ProjectMatch = { kind: "ok"; projectId: string } | { kind: "none" } | { kind: "ambiguous"; count: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Match a first-level folder to a project: the project's id, or its exact name. Never guesses. */
export function matchProject(projectKey: string, projects: ReadonlyArray<{ id: string; name: string }>): ProjectMatch {
  if (UUID.test(projectKey)) {
    const byId = projects.find((p) => p.id.toLowerCase() === projectKey.toLowerCase());
    if (byId) return { kind: "ok", projectId: byId.id };
  }
  const hits = projects.filter((p) => normalizeName(p.name) === projectKey);
  if (hits.length === 1) return { kind: "ok", projectId: hits[0]!.id };
  return hits.length === 0 ? { kind: "none" } : { kind: "ambiguous", count: hits.length };
}

export interface SeenFile {
  sizeBytes: number;
  mtimeMs: number;
}

export interface KnownFile extends SeenFile {
  state: "SEEN" | "READY" | "RUNNING";
  lastChangedAt: Date;
}

export type Classification =
  | { action: "new" }
  | { action: "changed" } // size or mtime differs: still being copied (or replaced)
  | { action: "ready" } // unchanged for long enough
  | { action: "keep" };

/**
 * Decide what the scanner does with a file it just saw.
 * `known` is the existing non-final row for the same path, or null. A file the processor has claimed is left alone.
 * The settle time is inclusive: unchanged for exactly `settleSec` is ready.
 */
export function classifyEntry(seen: SeenFile, known: KnownFile | null, now: Date, settleSec: number): Classification {
  if (!known) return { action: "new" };
  if (known.state === "RUNNING") return { action: "keep" };
  if (seen.sizeBytes !== known.sizeBytes || seen.mtimeMs !== known.mtimeMs) return { action: "changed" };
  if (known.state === "SEEN" && now.getTime() - known.lastChangedAt.getTime() >= settleSec * 1000) return { action: "ready" };
  return { action: "keep" };
}
