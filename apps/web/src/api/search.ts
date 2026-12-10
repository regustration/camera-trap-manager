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
  species?: string;
  type?: ObservationType;
  tagged?: "tagged" | "untagged";
  status?: TimeStatus;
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
  /** 1-5 stars a person gave the file, null = not rated. */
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

export const searchApi = {
  searchMedia: (projectId: string, f: SearchFilters, offset = 0, limit = 48) => {
    const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<SearchResult>(`/api/projects/${projectId}/media?${qs}`);
  },
};
