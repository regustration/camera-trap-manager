import { json, request } from "./client";
import type { ProjectStats } from "./stats";

export type ReportStatus = "DRAFT" | "PUBLISHING" | "PUBLISHED" | "FAILED";
export interface ReportSummary {
  id: string;
  title: string;
  status: ReportStatus;
  notionUrl: string | null;
  createdAt: string;
  publishedAt: string | null;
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
  deleted: boolean;
  shared: boolean;
}
export interface ReportDetail extends ReportSummary {
  projectId: string;
  periodFrom: string | null;
  periodTo: string | null;
  bodyText: string;
  error: string | null;
  editable: boolean;
  summary: ProjectStats["summary"];
  charts: Array<{ key: string; caption: string; svg: string }>;
  items: ReportItemView[];
  notionReady: boolean;
  shareReady: boolean;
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
}

export const reportsApi = {
  reports: (projectId: string) =>
    request<{ reports: ReportSummary[]; notionReady: boolean; shareReady: boolean }>(`/api/projects/${projectId}/reports`),
  createReport: (projectId: string, body: { title?: string; from?: string; to?: string; perSpecies?: number }) =>
    request<{ id: string }>(`/api/projects/${projectId}/reports`, json("POST", body)),
  report: (id: string) => request<ReportDetail>(`/api/reports/${id}`),
  reportCandidates: (id: string) => request<{ candidates: ReportCandidate[] }>(`/api/reports/${id}/candidates`),
  updateReport: (id: string, patch: { title?: string; bodyText?: string }) =>
    request<{ ok: true }>(`/api/reports/${id}`, json("PATCH", patch)),
  setReportItems: (id: string, items: Array<{ mediaId: string; speciesId: string | null }>) =>
    request<{ count: number }>(`/api/reports/${id}/items`, json("PUT", { items })),
  publishReport: (id: string) => request<{ status: string; notionUrl: string }>(`/api/reports/${id}/publish`, json("POST")),
  unshareReport: (id: string) => request<{ revoked: number }>(`/api/reports/${id}/unshare`, json("POST")),
};
