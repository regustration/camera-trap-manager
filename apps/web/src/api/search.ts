import { request } from "./client";
import type { PlayableMedia, TimeStatus } from "./media";
import type { ObservationType } from "./observations";

export interface SearchFilters {
  deployment?: string;
  camera?: string;
  /** One SD card of one camera. */
  batch?: string;
  /** Calendar days in each deployment's own timezone (YYYY-MM-DD). */
  from?: string;
  to?: string;
  /** One species id, or several separated by commas (any of them). */
  species?: string;
  type?: ObservationType;
  tagged?: "tagged" | "untagged";
  status?: TimeStatus | "NAME_MISMATCH";
  /** File name or note. */
  q?: string;
  /** At least this many stars. */
  minRating?: number | string;
  order?: "asc" | "desc";
}

export interface SearchItem extends PlayableMedia {
  type: "VIDEO" | "PHOTO";
  takenAt: string;
  timeStatus: TimeStatus;
  durationSec: number | null;
  hasThumb: boolean;
  /** 1-3 stars a person gave the file, null = not rated. */
  rating: number | null;
  note: string | null;
  deploymentId: string;
  cameraName: string;
  locationName: string | null;
  timezone: string;
  observations: Array<{ type: ObservationType; speciesName: string | null; count: number | null }>;
}

export interface SearchResult {
  total: number;
  offset: number;
  items: SearchItem[];
}

export interface EventCardFile extends PlayableMedia {
  type: "VIDEO" | "PHOTO";
  takenAt: string;
  durationSec: number | null;
  rating: number | null;
  note: string | null;
  hasThumb: boolean;
  /** Passed the search filters (the rest are in the event but did not match). */
  matched: boolean;
}
export interface EventCard {
  id: string;
  deploymentId: string;
  batchId: string | null;
  batchName: string | null;
  archived: boolean;
  cameraName: string;
  locationName: string | null;
  timezone: string;
  startAt: string;
  endAt: string;
  fileCount: number;
  videoCount: number;
  photoCount: number;
  /** Total length of the event's files in seconds; null when none has one. */
  durationSec: number | null;
  /** Highest star of its files, null = none rated. */
  maxRating: number | null;
  tagged: boolean;
  observations: Array<{ type: ObservationType; speciesName: string | null; count: number | null }>;
  keepBackup: boolean;
  backup: "done" | "pending" | null;
  previewMediaId: string | null;
  previewHasThumb: boolean;
  /** How many of its files passed the filters, and the first of them (the preview opens on its page). */
  matchedCount: number;
  firstHitId: string | null;
}
/** One page of an event's files (the preview reads them a page at a time). */
export interface EventFilesPage {
  total: number;
  offset: number;
  items: EventCardFile[];
}
export interface EventCardResult {
  total: number;
  offset: number;
  items: EventCard[];
}

export const searchApi = {
  eventCards: (projectId: string, f: SearchFilters, offset = 0, limit = 48) => {
    const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<EventCardResult>(`/api/projects/${projectId}/event-cards?${qs}`);
  },
  eventFiles: (projectId: string, eventId: string, f: SearchFilters, offset = 0, limit = 50, focus?: string) => {
    const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    if (focus) qs.set("focus", focus);
    return request<EventFilesPage>(`/api/projects/${projectId}/event-cards/${eventId}/files?${qs}`);
  },
  searchMedia: (projectId: string, f: SearchFilters, offset = 0, limit = 48) => {
    const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<SearchResult>(`/api/projects/${projectId}/media?${qs}`);
  },
};
