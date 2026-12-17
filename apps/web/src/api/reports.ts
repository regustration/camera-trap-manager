import { json, request } from "./client";
import type { PlayableMedia } from "./media";
import type { ProjectStats } from "./stats";

export type ReportStatus = "DRAFT" | "PUBLISHING" | "PUBLISHED" | "FAILED";
export interface ReportSummary {
  id: string;
  title: string;
  status: ReportStatus;
  notionUrl: string | null;
  createdAt: string;
  publishedAt: string | null;
  periodFrom: string | null;
  periodTo: string | null;
}
export interface ReportItemView {
  id: string;
  mediaId: string;
  speciesId: string | null;
  speciesName: string;
  filename: string;
  type: "VIDEO" | "PHOTO";
  takenAt: string | null;
  rating: number | null;
  sizeBytes: number;
  hasThumb: boolean;
  /** What the video dialog needs to play the file. */
  hasProxy: boolean;
  proxyHeight: number | null;
  proxySizeBytes: number | null;
  height: number | null;
  status: PlayableMedia["status"];
  deleted: boolean;
  shared: boolean;
}
export interface ReportDetail extends ReportSummary {
  projectId: string;
  snapshotAt: string;
  needsReview: boolean;
  bodyText: string;
  error: string | null;
  editable: boolean;
  summary: ProjectStats["summary"];
  chartKeys: string[];
  metric: "RAI" | "OI";
  independenceMin: number;
  charts: Array<{ key: string; caption: string; svg: string }>;
  speciesTable: ReportSpeciesRow[];
  chartCatalog: ReportChartOption[];
  items: ReportItemView[];
  notionReady: boolean;
  shareReady: boolean;
}
export interface ReportChartOption {
  key: string;
  label: string;
  description: string;
}
export interface ReportSpeciesRow {
  name: string;
  detections: number;
  rai: number | null;
  deployments: number;
  alien?: boolean;
}
export interface ReportCandidate {
  mediaId: string;
  speciesId: string | null;
  speciesName: string;
  rating: number | null;
  takenAt: string;
  filename: string;
  type: "VIDEO" | "PHOTO";
  sizeBytes: number;
  hasThumb: boolean;
  hasProxy: boolean;
  proxyHeight: number | null;
  proxySizeBytes: number | null;
  height: number | null;
  status: PlayableMedia["status"];
}

export const reportsApi = {
  reports: (projectId: string) =>
    request<{ reports: ReportSummary[]; notionReady: boolean; shareReady: boolean; chartCatalog: ReportChartOption[] }>(`/api/projects/${projectId}/reports`),
  createReport: (projectId: string, body: { title?: string; from?: string; to?: string; perSpecies?: number; charts?: string[]; metric?: "RAI" | "OI"; gap?: number }) =>
    request<{ id: string }>(`/api/projects/${projectId}/reports`, json("POST", body)),
  report: (id: string, includeUnselectedCharts = false) =>
    request<ReportDetail>(`/api/reports/${id}${includeUnselectedCharts ? "?includeUnselectedCharts=1" : ""}`),
  reportCandidates: (id: string) => request<{ candidates: ReportCandidate[] }>(`/api/reports/${id}/candidates`),
  updateReport: (id: string, patch: { title?: string; bodyText?: string; charts?: string[]; metric?: "RAI" | "OI"; reviewed?: true }) =>
    request<{ ok: true; chartKeys?: string[] }>(`/api/reports/${id}`, json("PATCH", patch)),
  /** Re-run the statistics with the latest data; the text is kept unless regenerateText. */
  refreshReport: (id: string, regenerateText = false) =>
    request<{ ok: true }>(`/api/reports/${id}/refresh`, json("POST", { regenerateText })),
  deleteReport: (id: string) => request<{ ok: true }>(`/api/reports/${id}`, json("DELETE")),
  setReportItems: (id: string, items: Array<{ mediaId: string; speciesId: string | null }>) =>
    request<{ count: number }>(`/api/reports/${id}/items`, json("PUT", { items })),
  publishReport: (id: string) => request<{ status: string; notionUrl: string }>(`/api/reports/${id}/publish`, json("POST")),
  unshareReport: (id: string) => request<{ revoked: number; notionTrashed: boolean; status: "DRAFT" }>(`/api/reports/${id}/unshare`, json("POST")),
};
