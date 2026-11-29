// Inbox page helpers (pure, so they can be tested without a browser).
import type { DeploymentSummary, InboxBatch } from "./api";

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

/** The scanner runs every few seconds; if it has not for this long the worker is probably not running. */
export const SCANNER_STALE_MS = 2 * 60_000;

export function scannerStale(scannedAt: string | null | undefined, now = Date.now()): boolean {
  return !scannedAt || now - Date.parse(scannedAt) > SCANNER_STALE_MS;
}

export const INBOX_STATUS_LABEL: Record<InboxBatch["status"], string> = {
  PENDING_ASSIGN: "待指派",
  ASSIGNED: "排隊中",
  PROCESSING: "處理中",
  REVIEW: "待檢查",
};

export const folderLabel = (folder: string | null) => folder ?? "（散檔）";
