// Words for the confirmation line above the event record sheet's download button.
import type { DeploymentSummary, ProjectBatch } from "@/api";

export interface SheetScope {
  deployment?: Pick<DeploymentSummary, "cameraName" | "locationName">;
  batch?: Pick<ProjectBatch, "cameraName"> | undefined;
  batchLabel: string;
  from: string;
  to: string;
  tagged: "" | "tagged" | "untagged";
  q: string;
}

/** "全部布設與批次" or "A01 · 溪谷、批次 261011-1014、2026-10-01 起、未標記、含「CAM005」". */
export function sheetScopeText(s: SheetScope): string {
  const parts: string[] = [];
  if (s.deployment) parts.push(`${s.deployment.cameraName}${s.deployment.locationName ? ` · ${s.deployment.locationName}` : ""}`);
  if (s.batch) parts.push(`批次 ${s.batchLabel}`);
  if (!s.deployment && !s.batch) parts.push("全部布設與批次");
  if (s.from && s.to) parts.push(`${s.from} 到 ${s.to}`);
  else if (s.from) parts.push(`${s.from} 起`);
  else if (s.to) parts.push(`${s.to} 前`);
  if (s.tagged) parts.push(s.tagged === "tagged" ? "已標記" : "未標記");
  if (s.q) parts.push(`含「${s.q}」`);
  return parts.join("、");
}
