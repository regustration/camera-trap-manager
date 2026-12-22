import { json, request } from "./client";

export type ScheduleStatus = "ACTIVE" | "PAUSED" | "ENDED";
export type VisitResult = "COLLECTED" | "NO_DATA" | "NOT_REACHED";
export type DueKind = "overdue" | "today" | "upcoming" | "later" | "unscheduled" | "stopped";

export interface ScheduleItem {
  id: string;
  cameraName: string;
  brand: string;
  locationName: string | null;
  timezone: string;
  scheduleStatus: ScheduleStatus;
  retrievalMonths: number | null;
  version?: number;
  /** YYYY-MM-DD */
  nextRetrievalOn: string | null;
  lastVisitOn: string | null;
  /** The deployment's own "today". */
  today: string;
  state: DueKind;
}
/** An outing with a station still waiting for its record. A group of its own: never added to the per-deployment numbers. */
export interface TripReminder {
  id: string;
  plannedOn: string;
  pending: number;
  total: number;
  state: DueKind;
  /** The zone the day was counted in, and whether the unfinished stations are in more than one. */
  timezone: string;
  mixedZones: boolean;
  today: string;
  stations: string[];
}
export interface ProjectSchedule {
  leadDays: number;
  trips: TripReminder[];
  items: ScheduleItem[];
  counts: { overdue: number; today: number; upcoming: number; unscheduled: number };
}

/** Where the import of a collected card stands. */
export type ImportState = "none" | "running" | "partial" | "failed" | "unverified" | "imported";
export interface BatchBrief {
  id: string;
  name: string | null;
  status: string;
  retrievedOn: string | null;
  curation: "IN_PROGRESS" | "COMPLETED" | "ARCHIVED";
  fileCount: number;
  mediaCount: number;
  source?: string;
  /** Files the card was meant to bring (null: the batch predates the file records). */
  expected?: number | null;
  /** Files not accounted for yet. */
  missing?: number;
  failedCount?: number;
  /** false: nothing can confirm this batch was complete. */
  verifiable?: boolean;
  completenessConfirmedAt?: string | null;
}
export interface RecoveryItem {
  id: string;
  tripId: string;
  deploymentId: string;
  cameraName: string;
  locationName: string | null;
  actualOn: string | null;
  importState: Exclude<ImportState, "imported">;
  importBatch: BatchBrief | null;
}
export interface Recovery {
  pending: RecoveryItem[];
  imported: number;
  counts: { none: number; running: number; partial: number; failed: number; unverified?: number };
}

export interface VisitPhoto {
  id: string;
  filename: string;
  sizeBytes: number;
}
export interface Visit {
  id: string;
  tripId: string;
  deploymentId: string;
  status: "PENDING" | "DONE";
  dueOn: string | null;
  actualOn: string | null;
  result: VisitResult | null;
  sdSwapped: boolean;
  batterySwapped: boolean;
  issues: string[];
  batteryPercent: number | null;
  clockOffsetSec: number | null;
  scheduleAfter: ScheduleStatus | null;
  nextRetrievalOn: string | null;
  scheduleApplied: boolean;
  notes: string | null;
  version: number;
  savedAt: string | null;
  importBatchId: string | null;
  /** null when the visit has nothing to import (not collected, or not saved yet). */
  importState: ImportState | null;
  importBatch: BatchBrief | null;
  photos: VisitPhoto[];
}
export interface TripVisit extends Visit {
  deployment: { id: string; cameraName: string; brand: string; locationName: string | null; timezone: string };
}
export interface Trip {
  id: string;
  projectId: string;
  plannedOn: string;
  note: string | null;
  createdAt: string;
  visits: TripVisit[];
}

export interface VisitInput {
  version: number;
  actualOn: string;
  result: VisitResult;
  sdSwapped: boolean;
  batterySwapped: boolean;
  issues: string[];
  batteryPercent?: number | null;
  clockOffsetSec?: number | null;
  scheduleAfter: ScheduleStatus;
  nextRetrievalOn?: string | null;
  retrievalMonths?: number | null;
  scheduleVersion?: number;
  notes?: string | null;
}

export const tripsApi = {
  schedule: (projectId: string) => request<ProjectSchedule>(`/api/projects/${projectId}/schedule`),
  setReminderLead: (projectId: string, leadDays: number) =>
    request<{ leadDays: number }>(`/api/projects/${projectId}/reminders`, json("PATCH", { leadDays })),
  setSchedule: (deploymentId: string, body: { retrievalMonths?: number | null; nextRetrievalOn?: string | null; scheduleStatus?: ScheduleStatus; note?: string; version?: number; confirmCurrent?: boolean }) =>
    request<{ scheduleStatus: ScheduleStatus; retrievalMonths: number | null; nextRetrievalOn: string | null }>(`/api/deployments/${deploymentId}/schedule`, json("PATCH", body)),
  /** A page of outings, newest first (50 by default). A full page means there may be more. */
  trips: (projectId: string, offset = 0, limit = 50, dates?: { from?: string; to?: string }) => request<Trip[]>(`/api/projects/${projectId}/trips?${new URLSearchParams({ offset: String(offset), limit: String(limit), ...(dates?.from ? { from: dates.from } : {}), ...(dates?.to ? { to: dates.to } : {}) })}`),
  createTrip: (projectId: string, body: { plannedOn: string; deploymentIds: string[]; note?: string }) =>
    request<Trip>(`/api/projects/${projectId}/trips`, json("POST", body)),
  trip: (id: string) => request<Trip>(`/api/trips/${id}`),
  addTripVisits: (tripId: string, deploymentIds: string[]) => request<Trip>(`/api/trips/${tripId}/visits`, json("POST", { deploymentIds })),
  removeVisit: (visitId: string, version: number) => request<null>(`/api/visits/${visitId}?version=${version}`, { method: "DELETE" }),
  saveVisit: (visitId: string, body: VisitInput) => request<Visit>(`/api/visits/${visitId}`, json("PUT", body)),
  uploadVisitPhoto: async (visitId: string, file: File): Promise<VisitPhoto> => {
    const res = await fetch(`/api/visits/${visitId}/photos?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": file.type },
      body: file,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.message ?? `HTTP ${res.status}`);
    return body as VisitPhoto;
  },
  recovery: (projectId: string) => request<Recovery>(`/api/projects/${projectId}/recovery`),
  candidateBatches: (visitId: string, offset = 0, limit = 30, dates?: { from?: string; to?: string }) => request<BatchBrief[]>(`/api/visits/${visitId}/candidate-batches?${new URLSearchParams({ offset: String(offset), limit: String(limit), ...(dates?.from ? { from: dates.from } : {}), ...(dates?.to ? { to: dates.to } : {}) })}`),
  linkBatch: (visitId: string, batchId: string, confirmDateMismatch = false) =>
    request<{ ok: true }>(`/api/visits/${visitId}/import-link`, json("POST", { batchId, confirmDateMismatch })),
  unlinkBatch: (visitId: string, batchId?: string) => request<null>(`/api/visits/${visitId}/import-link${batchId ? "?batchId=" + encodeURIComponent(batchId) : ""}`, { method: "DELETE" }),
  verifyImport: (visitId: string, batchId: string) => request<{ ok: true }>(`/api/visits/${visitId}/verify-import`, json("POST", { batchId })),
  removeVisitPhoto: (photoId: string) => request<null>(`/api/visit-photos/${photoId}`, { method: "DELETE" }),
  visitPhotoUrl: (photoId: string) => `/api/visit-photos/${photoId}`,
};
