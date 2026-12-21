import { download, json, request } from "./client";

export interface ExportOptions {
  deploymentIds?: string[];
  title?: string;
  description?: string;
  contributors?: Array<{ title: string; role?: string; organization?: string }>;
  samplingDesign?: string;
  licenses?: Array<{ scope: "data" | "media"; name: string }>;
  includeUnclassified?: boolean;
}

export interface ExportIssue {
  level: "error" | "warning";
  where: string;
  message: string;
  row?: number;
  field?: string;
}

export interface ExportCheck {
  ok: boolean;
  counts: { deployments: number; media: number; observations: number; events: number };
  issues: ExportIssue[];
}

/** The filters of the event record sheet: the same ones the media page uses. */
export interface EventSheetFilter {
  deployment?: string;
  batch?: string;
  from?: string;
  to?: string;
  tagged?: "tagged" | "untagged";
  q?: string;
}
export interface EventSheetSummary {
  project: string;
  events: number;
  untagged: number;
  tagged: number;
  files: number;
}
const sheetQuery = (f: EventSheetFilter) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const exportApi = {
  eventSheetSummary: (projectId: string, f: EventSheetFilter) =>
    request<EventSheetSummary>(`/api/projects/${projectId}/export/events/summary${sheetQuery(f)}`),
  eventSheetCsv: (projectId: string, f: EventSheetFilter) => download(`/api/projects/${projectId}/export/events.csv${sheetQuery(f)}`),
  exportCheck: (projectId: string, opts: ExportOptions) =>
    request<ExportCheck>(`/api/projects/${projectId}/export/camtrap-dp/check`, json("POST", opts)),
  exportZip: (projectId: string, opts: ExportOptions) =>
    download(`/api/projects/${projectId}/export/camtrap-dp.zip`, opts),
};
