import { request } from "./client";

export interface CorrectionRow {
  id: string;
  method: "ANCHOR" | "SHIFT" | "RANGE" | "MANUAL";
  offsetSec: number;
  /** batchId: the correction reaches that batch's files only (absent = the whole deployment). */
  scope: { rawFrom?: string | null; rawTo?: string | null; batchId?: string | null };
  anchorMediaId: string | null;
  anchorTrueTime: string | null;
  affectedCount: number;
  reason: string | null;
  createdAt: string;
  revertedAt: string | null;
}

export interface PreviewResult {
  method: string;
  offsetSec: number;
  rawFrom: string | null;
  rawTo: string | null;
  affected: Array<{ id: string; rawWall: string; beforeUtc: string; afterUtc: string }>;
}

export type CorrectionInput = {
  method: "ANCHOR";
  anchorId: string;
  /** Floating wall clock as ISO with Z, e.g. 2026-07-15T08:00:00Z. */
  trueWall: string;
  spanDays?: number;
};

export const correctionsApi = {
  corrections: (deploymentId: string) => request<CorrectionRow[]>(`/api/deployments/${deploymentId}/corrections`),
  preview: (tz: string, items: Array<{ id: string; rawWall: string }>, input: CorrectionInput) =>
    request<PreviewResult>("/api/corrections/preview", {
      method: "POST",
      body: JSON.stringify({ tz, items, input }),
    }),
  applyCorrection: (deploymentId: string, input: CorrectionInput, reason?: string, batchId?: string) =>
    request<{ correctionId: string; offsetSec: number; affected: number }>(
      `/api/deployments/${deploymentId}/corrections`,
      { method: "POST", body: JSON.stringify({ input, reason: reason || undefined, batchId }) },
    ),
  revertCorrection: (id: string) => request<{ ok: true }>(`/api/corrections/${id}/revert`, { method: "POST" }),
};
