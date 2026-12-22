// Events (one animal visit = a run of files) and the observations people tag on them.
import { json, request } from "./client";

export type ObservationType = "animal" | "human" | "vehicle" | "blank" | "unknown" | "unclassified";

export interface Observation {
  id: string;
  type: ObservationType;
  speciesId: string | null;
  speciesName: string | null;
  scientificName: string | null;
  count: number | null;
  lifeStage: "adult" | "subadult" | "juvenile" | null;
  sex: "female" | "male" | null;
  behavior: string | null;
  comments: string | null;
  updatedAt: string;
  taggedBy: string | null;
}

export interface ObservationInput {
  type: ObservationType;
  speciesId?: string | null;
  count?: number | null;
  lifeStage?: Observation["lifeStage"];
  sex?: Observation["sex"];
  behavior?: string | null;
  comments?: string | null;
}

export interface EventRow {
  id: string;
  /** The batch (SD card) the event belongs to; events never span two batches. Null only for media that never had one. */
  batchId: string | null;
  startAt: string;
  endAt: string;
  media: Array<{
    id: string;
    filename: string;
    type: "VIDEO" | "PHOTO";
    hasThumb: boolean;
    /** The 720p copy exists; otherwise the player falls back to the (large) original. */
    hasProxy: boolean;
    durationSec: number | null;
    /** The original was copied to the key-video backup folder. */
    backedUp: boolean;
    /** 1-3 stars, null = not rated. */
    rating: number | null;
    note: string | null;
  }>;
  /** A person flagged this event as a key video: its originals are copied by `backup-videos`. */
  keepBackup: boolean;
  observations: Observation[];
}

export const observationsApi = {
  eventTarget: (id: string) => request<{ projectId: string; deploymentId: string; batchId: string | null }>(`/api/events/${id}/target`),
  events: (deploymentId: string, batchId = "") =>
    request<{ timezone: string; events: EventRow[] }>(
      `/api/deployments/${deploymentId}/events${batchId ? `?batchId=${batchId}` : ""}`,
    ),
  markEventsBlank: (deploymentId: string, eventIds: string[]) =>
    request<{ marked: number; skipped: number; notFound: number }>(
      `/api/deployments/${deploymentId}/events/mark-blank`,
      json("POST", { eventIds }),
    ),
  setKeepBackup: (eventId: string, keep: boolean) =>
    request<{ keepBackup: boolean }>(`/api/events/${eventId}/keep-backup`, json("PUT", { keep })),
  addObservation: (eventId: string, body: ObservationInput) =>
    request<Observation>(`/api/events/${eventId}/observations`, json("POST", body)),
  updateObservation: (id: string, body: ObservationInput) =>
    request<Observation>(`/api/observations/${id}`, json("PATCH", body)),
  deleteObservation: (id: string) => request<{ ok: true }>(`/api/observations/${id}`, json("DELETE")),
};
