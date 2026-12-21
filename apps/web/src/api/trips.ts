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
  /** YYYY-MM-DD */
  nextRetrievalOn: string | null;
  lastVisitOn: string | null;
  /** The deployment's own "today". */
  today: string;
  state: DueKind;
}
export interface ProjectSchedule {
  leadDays: number;
  items: ScheduleItem[];
  counts: { overdue: number; today: number; upcoming: number; unscheduled: number };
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
  notes?: string | null;
}

export const tripsApi = {
  schedule: (projectId: string) => request<ProjectSchedule>(`/api/projects/${projectId}/schedule`),
  setReminderLead: (projectId: string, leadDays: number) =>
    request<{ leadDays: number }>(`/api/projects/${projectId}/reminders`, json("PATCH", { leadDays })),
  setSchedule: (deploymentId: string, body: { retrievalMonths?: number | null; nextRetrievalOn?: string | null; scheduleStatus?: ScheduleStatus; note?: string }) =>
    request<{ scheduleStatus: ScheduleStatus; retrievalMonths: number | null; nextRetrievalOn: string | null }>(`/api/deployments/${deploymentId}/schedule`, json("PATCH", body)),
  trips: (projectId: string) => request<Trip[]>(`/api/projects/${projectId}/trips`),
  createTrip: (projectId: string, body: { plannedOn: string; deploymentIds: string[]; note?: string }) =>
    request<Trip>(`/api/projects/${projectId}/trips`, json("POST", body)),
  addTripVisits: (tripId: string, deploymentIds: string[]) => request<Trip>(`/api/trips/${tripId}/visits`, json("POST", { deploymentIds })),
  removeVisit: (visitId: string) => request<null>(`/api/visits/${visitId}`, { method: "DELETE" }),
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
  removeVisitPhoto: (photoId: string) => request<null>(`/api/visit-photos/${photoId}`, { method: "DELETE" }),
  visitPhotoUrl: (photoId: string) => `/api/visit-photos/${photoId}`,
};
