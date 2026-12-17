// Inbox page helpers (pure, so they can be tested without a browser).
import type { DeploymentSummary, InboxBatch } from "@/api";

type Span = Pick<DeploymentSummary, "deploymentStart" | "deploymentEnd">;

/**
 * Does the deployment's period contain every file's modification time in the batch?
 * A hint only (the page never picks a deployment for the person): a missing end means "still running".
 */
export function fitsDeployment(dep: Span, from: string | null, to: string | null): boolean {
  if (!from || !to) return false;
  const start = dep.deploymentStart ? Date.parse(dep.deploymentStart) : -Infinity;
  const end = dep.deploymentEnd ? Date.parse(dep.deploymentEnd) : Infinity;
  return Date.parse(from) >= start && Date.parse(to) <= end;
}

export interface DeploymentChoice {
  id: string;
  label: string;
  fits: boolean;
}

/** Deployments for the batch's select box: the ones whose period fits come first and are marked. */
export function deploymentChoices(
  deps: Array<Span & Pick<DeploymentSummary, "id" | "cameraName" | "locationName">>,
  batch: Pick<InboxBatch, "mtimeFrom" | "mtimeTo">,
): DeploymentChoice[] {
  return deps
    .map((d) => ({
      id: d.id,
      label: `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`,
      fits: fitsDeployment(d, batch.mtimeFrom, batch.mtimeTo),
    }))
    .sort((a, b) => Number(b.fits) - Number(a.fits) || a.label.localeCompare(b.label, "zh-Hant"));
}

/**
 * The deployment to preselect for a batch, or "" when it would be a guess. Only deployments whose period fits the
 * files count; a folder named after a camera narrows it to that camera; with one camera left, its newest deployment.
 * Only a preselection: the person still presses the button.
 */
export function defaultDeploymentId(
  deps: Array<Span & Pick<DeploymentSummary, "id" | "cameraName">>,
  batch: Pick<InboxBatch, "folder" | "mtimeFrom" | "mtimeTo">,
): string {
  let pool = deps.filter((d) => fitsDeployment(d, batch.mtimeFrom, batch.mtimeTo));
  const folder = batch.folder?.toLowerCase();
  const named = folder ? pool.filter((d) => folder.includes(d.cameraName.toLowerCase())) : [];
  if (named.length) pool = named;
  if (new Set(pool.map((d) => d.cameraName)).size !== 1) return "";
  const start = (d: Span) => (d.deploymentStart ? Date.parse(d.deploymentStart) : -Infinity);
  return [...pool].sort((a, b) => start(b) - start(a))[0]!.id;
}

/** Today (YYYY-MM-DD) on this computer: the usual collection day, since cards are normally imported the day they come back. */
export const today = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Calendar day (YYYY-MM-DD) of an instant in a timezone. */
export const dayIn = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export interface AssignHint {
  /** First and last day of the files (their modification times, in the deployment's timezone). */
  firstDay: string;
  lastDay: string;
  /** The deployment's previous card, or null when this would be its first. */
  previous: { retrievedOn: string; name: string | null } | null;
  /** The new files start before the previous card was collected: dates overlap. The only case that warns. */
  overlap: boolean;
  /** Days between the previous collection and the first file (shown, never judged); null when overlapping or no previous. */
  gapDays: number | null;
}

/** What to tell the person who is about to assign a batch to a deployment. null while the batch has no time range. */
export function assignHint(
  batch: Pick<InboxBatch, "mtimeFrom" | "mtimeTo">,
  dep: Pick<DeploymentSummary, "timezone">,
  previous: { retrievedOn: string; name: string | null } | undefined,
): AssignHint | null {
  if (!batch.mtimeFrom || !batch.mtimeTo) return null;
  const firstDay = dayIn(batch.mtimeFrom, dep.timezone);
  const lastDay = dayIn(batch.mtimeTo, dep.timezone);
  const overlap = !!previous && firstDay < previous.retrievedOn;
  return {
    firstDay,
    lastDay,
    previous: previous ?? null,
    overlap,
    gapDays: previous && !overlap ? daysBetween(previous.retrievedOn, firstDay) : null,
  };
}

/** The scanner runs every few seconds; if it has not for this long the worker is probably not running. */
export const SCANNER_STALE_MS = 2 * 60_000;

export function scannerStale(scannedAt: string | null | undefined, now = Date.now()): boolean {
  return !scannedAt || now - Date.parse(scannedAt) > SCANNER_STALE_MS;
}

/** A note about cloud upload, or null when there is nothing worth saying (or the number is too old to trust). */
export function syncNote(
  sync: { measuredAt: string; pendingBytes: number; thresholdBytes: number; paused: boolean } | null | undefined,
  now = Date.now(),
): { text: string; warn: boolean } | null {
  if (!sync || now - Date.parse(sync.measuredAt) > SCANNER_STALE_MS) return null;
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1);
  if (sync.paused) {
    return { warn: true, text: `雲端同步中：約 ${gb(sync.pendingBytes)} GB 還沒上傳完（上限 ${gb(sync.thresholdBytes)} GB），暫停匯入新檔案，等上傳完會自動繼續。已經領取的檔案會處理完，標記不受影響。` };
  }
  if (sync.pendingBytes >= 1024 ** 3) {
    return { warn: false, text: `雲端同步中：約 ${gb(sync.pendingBytes)} GB 還沒上傳完。可以先標記；公開平台要等上傳完才讀得到這些檔案。` };
  }
  return null;
}

export const INBOX_STATUS_LABEL: Record<InboxBatch["status"], string> = {
  PENDING_ASSIGN: "待指派",
  ASSIGNED: "排隊中",
  PROCESSING: "處理中",
  REVIEW: "匯入時有時間警示",
};

export const folderLabel = (folder: string | null) => folder ?? "（散檔）";

export interface InboxOverview {
  /** The scanner has never run, or not lately: files put in the inbox may simply not be listed yet. */
  scan: "never" | "stale" | "fresh";
  /** Batches found and waiting for a person to pick their deployment. */
  waiting: number;
  /** Batches queued or being imported by the worker. */
  working: number;
  /** Finished imports that ended with a time warning. History: it says nothing about how many files are suspect now. */
  warned: number;
}

/** The three things the inbox page must keep apart: not scanned yet, waiting for assignment, warned at import. */
export function inboxOverview(
  scan: { scannedAt: string } | null | undefined,
  batches: ReadonlyArray<Pick<InboxBatch, "status">>,
  now = Date.now(),
): InboxOverview {
  return {
    scan: !scan ? "never" : scannerStale(scan.scannedAt, now) ? "stale" : "fresh",
    waiting: batches.filter((b) => b.status === "PENDING_ASSIGN").length,
    working: batches.filter((b) => b.status === "ASSIGNED" || b.status === "PROCESSING").length,
    warned: batches.filter((b) => b.status === "REVIEW").length,
  };
}
