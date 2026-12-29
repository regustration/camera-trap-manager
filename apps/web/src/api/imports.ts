// Getting files in: the inbox folder scan and the browser upload.
import { ApiError, json, notifyUnauthorized, request } from "./client";

export type UploadResult =
  | { status: "imported"; mediaId: string; timeStatus: string; issues: string[] }
  | { status: "duplicate" }
  | { status: "failed"; error: string };

/**
 * Send one file as raw bytes. XMLHttpRequest rather than fetch because only XHR reports upload progress.
 * `signal` aborts the request (used by the cancel button).
 */
function uploadFile(
  batchId: string,
  file: File,
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const qs = new URLSearchParams({ name: file.name, size: String(file.size), lastModified: String(file.lastModified) });
    xhr.open("PUT", `/api/import-batches/${batchId}/files?${qs}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
    xhr.onload = () => {
      let body: { message?: string; error?: string } | UploadResult | null = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as UploadResult);
      if (xhr.status === 401) notifyUnauthorized();
      const msg = (body as { message?: string; error?: string } | null)?.message ?? `HTTP ${xhr.status}`;
      reject(new ApiError(xhr.status, msg));
    };
    xhr.onerror = () => reject(new ApiError(0, "網路中斷或無法連線到伺服器"));
    xhr.onabort = () => reject(new ApiError(0, "已取消"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export type InboxStatus = "PENDING_ASSIGN" | "ASSIGNED" | "PROCESSING" | "REVIEW";

export interface InboxBatch {
  id: string;
  status: InboxStatus;
  /** Second-level folder name; null = files lying directly in the project folder. */
  folder: string | null;
  createdAt: string;
  fileCount: number;
  totalBytes: number;
  mtimeFrom: string | null;
  mtimeTo: string | null;
  /** Files still being copied (size or time still changing). */
  copying: number;
  progress: { done: number; total: number; imported: number; duplicate: number; failed: number };
  deploymentId: string | null;
  camera: string | null;
  locationName: string | null;
}

/** What a new card of a deployment most likely was: the previous card's collection day and camera. */
export interface BatchDefaults {
  startedOn: string | null;
  cameraId: string;
  previousName: string | null;
}

/** This placement as entered; left out, the server uses the defaults. */
export interface Placement {
  startedOn?: string;
  cameraId?: string;
}

export interface InboxResponse {
  /** Per deployment, while something waits to be assigned. */
  defaults: Record<string, BatchDefaults>;
  scan: { scannedAt: string; warnings: string[] } | null;
  /** Estimated bytes waiting to upload to the cloud; null when the worker does not measure it. */
  sync: { measuredAt: string; pendingBytes: number; thresholdBytes: number; paused: boolean } | null;
  batches: InboxBatch[];
  /** Per deployment: when its previous card was collected (YYYY-MM-DD) and what that batch is called. */
  previous: Record<string, { retrievedOn: string; name: string | null }>;
}

export const importsApi = {
  retryInbox: (batchId: string, visitId: string) => request<{ restored: number }>(`/api/import-batches/${batchId}/retry-inbox`, json("POST", { visitId })),
  missingImportFiles: (batchId: string) => request<{ id: string; name: string; size: number | null; lastModified: number | null; error: string | null }[]>(`/api/import-batches/${batchId}/missing-files`),
  inbox: (projectId: string) => request<InboxResponse>(`/api/projects/${projectId}/inbox`),
  assignInboxBatch: (batchId: string, deploymentId: string, retrievedOn?: string, link?: { visitId: string; confirmDateMismatch?: boolean }, placement?: Placement) =>
    request<{ ok: true }>(`/api/import-batches/${batchId}/assign`, json("POST", { deploymentId, retrievedOn, ...link, ...placement })),
  batchDefaults: (deploymentId: string) => request<BatchDefaults>(`/api/deployments/${deploymentId}/batch-defaults`),
  /** visitId: the inspection this card belongs to. A second round for it continues the same batch. */
  startImport: (
    deploymentId: string,
    retrievedOn?: string,
    link?: Placement & {
      visitId?: string;
      confirmDateMismatch?: boolean;
      /** The list picked for this card: registered first, so the server knows what the card was meant to bring. */
      files?: { name: string; size: number; lastModified: number; replacesItemId?: string }[];
      /** Continue this batch (the same card, files that did not arrive). Without it a visit that has a batch is refused. */
      retryBatchId?: string;
    },
  ) =>
    request<{ batchId: string; resumed?: boolean }>(`/api/deployments/${deploymentId}/import-batches`, json("POST", { retrievedOn, ...link })),
  finishImport: (batchId: string) =>
    request<{ imported: number; suspect: number; expected: number | null; missing: number; failed: number; complete: boolean | null }>(`/api/import-batches/${batchId}/finish`, json("POST")),
  uploadFile,
};
