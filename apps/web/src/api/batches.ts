import { json, request } from "./client";

/** Where a batch is in the person-side workflow (separate from the import status). */
export type Curation = "IN_PROGRESS" | "COMPLETED" | "ARCHIVED";

/** One SD card of one camera, as the batch list returns it. */
export interface ProjectBatch {
  id: string;
  /** "YYYYMMDD-MMDD". */
  name: string | null;
  /** The day the camera was set out (YYYY-MM-DD); null on older batches. */
  startedOn: string | null;
  /** The day the card was collected (YYYY-MM-DD). */
  retrievedOn: string | null;
  curation: Curation;
  /** When it was marked completed / archived (null while it has not been, or after a reopen). */
  completedAt: string | null;
  archivedAt: string | null;
  status: string;
  deploymentId: string;
  timezone: string;
  locationName: string | null;
  cameraId: string;
  cameraName: string;
  /** The card shows another camera's name than the one registered; null when they agree or nothing was read. */
  otherCamera?: { read: string; cameraId: string | null; cameraName: string | null } | null;
  mediaCount: number;
  firstAt: string | null;
  lastAt: string | null;
  eventCount: number;
  untaggedEventCount: number;
  /** Files whose time still looks wrong. */
  suspectCount: number;
}

/** What the batch routes answer after a change. */
export type BatchState = Pick<ProjectBatch, "id" | "name" | "startedOn" | "retrievedOn" | "curation" | "completedAt" | "archivedAt">;

export const batchesApi = {
  batches: (projectId: string) => request<{ batches: ProjectBatch[] }>(`/api/projects/${projectId}/batches`),
  updateBatch: (id: string, body: { name?: string; retrievedOn?: string; startedOn?: string; cameraId?: string }) =>
    request<BatchState>(`/api/batches/${id}`, json("PATCH", body)),
  /** complete -> archive -> reopen (reopen is also the unlock of an archived batch). */
  batchAction: (id: string, action: "complete" | "archive" | "reopen") =>
    request<BatchState>(`/api/batches/${id}/${action}`, { method: "POST" }),
};
