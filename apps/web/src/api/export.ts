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

export const exportApi = {
  exportCheck: (projectId: string, opts: ExportOptions) =>
    request<ExportCheck>(`/api/projects/${projectId}/export/camtrap-dp/check`, json("POST", opts)),
  exportZip: (projectId: string, opts: ExportOptions) =>
    download(`/api/projects/${projectId}/export/camtrap-dp.zip`, opts),
};
