import type { Role } from "./auth";
import type { Curation } from "./batches";
import { request } from "./client";

/** Where a "work day" starts: the viewer's own timezone. */
const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export interface DashboardHeadline {
  cameraCount: number;
  deploymentCount: number;
  mediaCount: number;
  suspectCount: number;
  failedCount: number;
  eventCount: number;
  untaggedEventCount: number;
  pendingBackupCount: number;
  lastImportAt: string | null;
  lastTaggedAt: string | null;
}
export interface DashboardOverview {
  today: string;
  projects: Array<DashboardHeadline & { id: string; name: string; description: string | null; role: Role; weekly: number[] }>;
}
export type DayCounts = Record<string, number>;
export interface ProjectDashboard extends DashboardHeadline {
  today: string;
  tz: string;
  calendarDays: number;
  activity: { imported: DayCounts; tagged: DayCounts; captured: DayCounts };
  deployments: Array<{
    id: string;
    cameraName: string;
    locationName: string | null;
    timezone: string;
    deploymentStart: string | null;
    deploymentEnd: string | null;
    mediaCount: number;
    lastMediaAt: string | null;
    suspectCount: number;
    eventCount: number;
    untaggedEventCount: number;
  }>;
  recentBatches: Array<{
    id: string;
    /** "YYYYMMDD-MMDD"; null while an inbox batch waits for a deployment. */
    name: string | null;
    curation: Curation;
    eventCount: number;
    untaggedEventCount: number;
    createdAt: string;
    fileCount: number;
    status: string;
    uploadedBy: string;
    camera: string | null;
    locationName: string | null;
  }>;
  contributors: Array<{ name: string; count: number; lastAt: string | null }>;
  contributorDays: number;
}

export const dashboardApi = {
  dashboard: () => request<DashboardOverview>(`/api/dashboard?tz=${encodeURIComponent(browserTz())}`),
  projectDashboard: (projectId: string) =>
    request<ProjectDashboard>(`/api/projects/${projectId}/dashboard?tz=${encodeURIComponent(browserTz())}`),
};
