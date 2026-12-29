import { json, request } from "./client";

export type TimeStatus = "OK" | "SUSPECT" | "CORRECTED";

/** What the worker read off the burned-in strip. nameMatches null = cannot tell (not read yet / no name on the camera). */
export interface OverlayInfo {
  read: boolean;
  cameraName: string | null;
  temperatureC: number | null;
  pressureInHg: number | null;
  /** The camera clock as printed on the frame (floating, like cameraTimeRaw). */
  time: string | null;
  nameMatches: boolean | null;
  /** The name registered on the camera of this file's card. */
  registeredName?: string | null;
}

export interface MediaRow {
  id: string;
  originalFilename: string;
  type: "VIDEO" | "PHOTO";
  /** Camera wall clock as recorded (floating: read the UTC fields as-is). */
  cameraTimeRaw: string;
  /** Real instant. */
  takenAt: string;
  appliedOffsetSec: number;
  timeStatus: TimeStatus;
  timeNote: string | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  sizeBytes: number;
  eventId: string | null;
  batchId: string | null;
  sequenceNumber: number | null;
  /** 1-3 stars a person gave the file, null = not rated. */
  rating: number | null;
  /** Derived-file processing: thumbnail + 720p proxy are made by the worker after import. */
  status: "PENDING" | "PROCESSING" | "READY" | "FAILED";
  hasThumb: boolean;
  hasProxy: boolean;
  proxyWidth: number | null;
  proxyHeight: number | null;
  proxySizeBytes: number | null;
  overlay: OverlayInfo;
}

/** What the video dialog needs: both a table row and a search hit qualify. */
export type PlayableMedia = Pick<
  MediaRow,
  "id" | "originalFilename" | "hasProxy" | "proxyHeight" | "proxySizeBytes" | "height" | "sizeBytes" | "status"
>;

export const mediaApi = {
  media: (deploymentId: string, batchId = "") =>
    request<{ timezone: string; media: MediaRow[] }>(
      `/api/deployments/${deploymentId}/media${batchId ? `?batchId=${batchId}` : ""}`,
    ),
  annotateMedia: (mediaId: string, patch: { rating?: number | null; note?: string | null }) =>
    request<{ rating: number | null; note: string | null }>(`/api/media/${mediaId}/annotation`, json("PATCH", patch)),
  /** The OCR misread the camera name on these files: store the name registered on the camera instead (raw OCR text is kept). */
  correctOverlayName: (deploymentId: string, mediaIds: string[]) =>
    request<{ updated: number; name: string }>(`/api/deployments/${deploymentId}/overlay-name`, json("POST", { mediaIds })),
  /** Hand-correct the temperature / pressure read off the burned-in strip (null clears a value). */
  correctOverlayValues: (mediaId: string, patch: { temperatureC?: number | null; pressureInHg?: number | null }) =>
    request<{ temperatureC: number | null; pressureInHg: number | null }>(`/api/media/${mediaId}/overlay`, json("PATCH", patch)),
  /** The untouched original (large, may use codecs browsers dislike). */
  streamUrl: (mediaId: string) => `/api/media/${mediaId}/stream`,
  /** 720p H.264/AAC browsing copy. */
  proxyUrl: (mediaId: string) => `/api/media/${mediaId}/proxy`,
  thumbUrl: (mediaId: string) => `/api/media/${mediaId}/thumb`,
};
