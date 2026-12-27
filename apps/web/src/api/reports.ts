import { json, request } from "./client";
import type { PlayableMedia } from "./media";
import type { ProjectStats } from "./stats";
import type { ReportLayout, ReportPayload, ReportSection, ReportSectionBlock } from "@ctm/core/report";

export interface ReportSummary {
  id: string;
  title: string;
  /** On the report website right now. */
  published: boolean;
  createdAt: string;
  periodFrom: string | null;
  periodTo: string | null;
}
export interface ReportItemView {
  id: string;
  mediaId: string;
  speciesId: string | null;
  speciesName: string;
  /** Every species (and 人, 車輛) recorded in the file, with how many. */
  contents: Array<{ kind: "animal" | "human" | "vehicle"; name: string; count: number; alien: boolean; protectedLevel: "I" | "II" | "III" | null }>;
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
  /** Ready-made paragraphs by topic, to put into the text. */
  textSections: ReportSection[];
  summary: ProjectStats["summary"];
  chartKeys: string[];
  metric: "RAI" | "OI";
  independenceMin: number;
  charts: Array<{ key: string; caption: string; svg: string }>;
  speciesTable: ReportSpeciesRow[];
  chartCatalog: ReportChartOption[];
  items: ReportItemView[];
  shareReady: boolean;
}
export interface ReportChartOption {
  key: string;
  label: string;
  description: string;
}
export interface ReportSpeciesRow {
  name: string;
  scientificName?: string | null;
  detections: number;
  rai: number | null;
  deployments: number;
  alien?: boolean;
}
/** A species (or 其他) that has rated files, with how many. */
export interface ReportCandidateFilter {
  key: string;
  name: string;
  count: number;
}

export interface ReportCandidate {
  mediaId: string;
  speciesId: string | null;
  speciesName: string;
  /** Already in the report: the dialog offers 移出報告 instead of 加入. */
  featured: boolean;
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
  /** Every species (and 人, 車輛) recorded in the file, with how many. */
  contents: Array<{ kind: "animal" | "human" | "vehicle"; name: string; count: number; alien: boolean; protectedLevel: "I" | "II" | "III" | null }>;
  note: string | null;
}

/** A problem in the report website's markdown. */
export interface ViewerIssue {
  line: number;
  severity: "error" | "warning";
  code: string;
  message: string;
}
export interface ViewerState {
  published: boolean;
  token: string | null;
  /** Address to hand out (REPORT_VIEWER_URL#token); null when the viewer's address is not configured. */
  url: string | null;
  rev: number;
  publishedAt: string | null;
  viewerConfigured: boolean;
}
export interface ReportViewerDetail {
  markdown: string;
  /** false = still the generated draft, not saved yet. */
  isCustom: boolean;
  issues: ViewerIssue[];
  goneItems: number;
  state: ViewerState;
  /** The published page already matches what is shown now. */
  upToDate: boolean;
}

export const reportsApi = {
  reports: (projectId: string) =>
    request<{ reports: ReportSummary[]; shareReady: boolean; chartCatalog: ReportChartOption[] }>(`/api/projects/${projectId}/reports`),
  createReport: (projectId: string, body: { title?: string; from?: string; to?: string; perSpecies?: number; charts?: string[]; metric?: "RAI" | "OI"; gap?: number }) =>
    request<{ id: string }>(`/api/projects/${projectId}/reports`, json("POST", body)),
  report: (id: string, includeUnselectedCharts = false) =>
    request<ReportDetail>(`/api/reports/${id}${includeUnselectedCharts ? "?includeUnselectedCharts=1" : ""}`),
  /** `species`: a species id, "other" or "none"; without it, the best 60 of all. */
  reportCandidates: (id: string, species = "") =>
    request<{ candidates: ReportCandidate[]; filters: ReportCandidateFilter[] }>(`/api/reports/${id}/candidates${species ? `?species=${encodeURIComponent(species)}` : ""}`),
  updateReport: (id: string, patch: { title?: string; bodyText?: string; charts?: string[]; metric?: "RAI" | "OI"; reviewed?: true; layout?: ReportLayout }) =>
    request<{ ok: true; chartKeys?: string[] }>(`/api/reports/${id}`, json("PATCH", patch)),
  /** Re-run the statistics with the latest data; the text is kept unless regenerateText. */
  refreshReport: (id: string, regenerateText = false) =>
    request<{ ok: true }>(`/api/reports/${id}/refresh`, json("POST", { regenerateText })),
  deleteReport: (id: string) => request<{ ok: true }>(`/api/reports/${id}`, json("DELETE")),
  setReportItems: (id: string, items: Array<{ mediaId: string; speciesId: string | null }>) =>
    request<{ count: number }>(`/api/reports/${id}/items`, json("PUT", { items })),
  reportViewer: (id: string) => request<ReportViewerDetail>(`/api/reports/${id}/viewer`),
  saveReportViewer: (id: string, body: { markdown?: string }) =>
    request<{ ok: true; issues: ViewerIssue[] }>(`/api/reports/${id}/viewer`, json("PUT", body)),
  reportViewerPreview: (id: string) => request<{ payload: ReportPayload; issues: ViewerIssue[]; sections: ReportSectionBlock[]; hidden: string[] }>(`/api/reports/${id}/viewer/preview`),
  publishReportViewer: (id: string) => request<{ state: ViewerState }>(`/api/reports/${id}/viewer/publish`, json("POST")),
  unpublishReportViewer: (id: string) => request<{ state: ViewerState }>(`/api/reports/${id}/viewer/unpublish`, json("POST")),
  rotateReportViewer: (id: string) => request<{ state: ViewerState }>(`/api/reports/${id}/viewer/rotate`, json("POST")),
};
