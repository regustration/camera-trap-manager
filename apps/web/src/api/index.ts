export type Role = "VIEWER" | "EDITOR" | "ADMIN";

export interface MeResponse {
  user: { id: string; email: string; name: string | null; isSuperuser: boolean };
  /** Import features this server runs. Off on a public server: the pages are hidden and the API answers 404. */
  capabilities: { inbox: boolean; upload: boolean };
  projects: Array<{ id: string; name: string; description: string | null; role: Role }>;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  isSuperuser: boolean;
  /** false = account created without a password yet (cannot log in). */
  hasPassword: boolean;
  projects: Array<{ id: string; name: string; role: Role }>;
}

export interface Member {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
}

export interface Camera {
  id: string;
  name: string;
  brand: string;
  model: string | null;
  serial: string | null;
  overlayName: string | null;
  note: string | null;
  deploymentCount: number;
}

export interface CameraInput {
  name: string;
  brand: string;
  model?: string | null;
  serial?: string | null;
  overlayName?: string | null;
  note?: string | null;
}

/** Everything the deployment form edits. Start/end are LOCAL wall-clock strings in `timezone`. */
export interface DeploymentInput {
  cameraId: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinateUncertainty: number | null;
  cameraHeight: number | null;
  cameraTilt: number | null;
  detectionDistance: number | null;
  baitUse: boolean | null;
  habitat: string | null;
  timezone: string;
  startLocal: string | null;
  endLocal: string | null;
  note: string | null;
}

export interface DeploymentSummary extends Omit<DeploymentInput, "startLocal" | "endLocal"> {
  id: string;
  projectId: string;
  projectName: string;
  /** The caller's role in this deployment's project. */
  role: Role;
  cameraName: string;
  brand: string;
  cameraModel: string | null;
  /** The name the camera prints on its strip (e.g. CORE_CAM); null = not registered. */
  cameraOverlayName: string | null;
  startLocal: string | null;
  endLocal: string | null;
  deploymentStart: string | null;
  deploymentEnd: string | null;
  mediaCount: number;
  suspectCount: number;
  correctedCount: number;
}

/** Where a batch is in the person-side workflow (separate from the import status). */
export type Curation = "IN_PROGRESS" | "COMPLETED" | "ARCHIVED";

/** One SD card of one camera, as the batch list returns it. */
export interface ProjectBatch {
  id: string;
  /** "YYYYMMDD-MMDD". */
  name: string | null;
  /** The day the card was collected (YYYY-MM-DD). */
  retrievedOn: string | null;
  curation: Curation;
  /** When it was marked completed / archived (null while it has not been, or after a reopen). */
  completedAt: string | null;
  archivedAt: string | null;
  status: string;
  deploymentId: string;
  timezone: string;
  locationName: string | null;
  cameraId: string;
  cameraName: string;
  mediaCount: number;
  firstAt: string | null;
  lastAt: string | null;
  eventCount: number;
  untaggedEventCount: number;
}

/** What the batch routes answer after a change. */
export type BatchState = Pick<ProjectBatch, "id" | "name" | "retrievedOn" | "curation" | "completedAt" | "archivedAt">;

export type TimeStatus = "OK" | "SUSPECT" | "CORRECTED";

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

export interface StatsFilters {
  from?: string;
  to?: string;
  deployment?: string;
  /** Minutes within which records of one species at one deployment count as the same detection. */
  gap?: number;
}

export interface SpeciesStat {
  speciesId: string | null;
  name: string;
  scientificName: string | null;
  events: number;
  detections: number;
  individuals: number;
  deployments: number;
  firstSeen: string;
  lastSeen: string;
  rai: number | null;
  hourly: number[];
}

export interface DeploymentStat {
  id: string;
  cameraName: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  cameraDays: number;
  files: number;
  events: number;
  detections: number;
  speciesCount: number;
  rai: number | null;
  top: Array<{ name: string; detections: number }>;
}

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

export interface ProjectStats {
  independenceMin: number;
  summary: {
    deployments: number;
    cameraDays: number;
    files: number;
    events: number;
    taggedEvents: number;
    untaggedEvents: number;
    humanEvents: number;
    vehicleEvents: number;
    blankEvents: number;
    speciesCount: number;
    detections: number;
    rai: number | null;
  };
  species: SpeciesStat[];
  deployments: DeploymentStat[];
  hourly: number[];
  monthly: Array<{ month: string; detections: number }>;
}

export interface SearchResult {
  total: number;
  offset: number;
  items: SearchItem[];
}

/** What the worker read off the burned-in strip. nameMatches null = cannot tell (not read yet / no name on the camera). */
export interface OverlayInfo {
  read: boolean;
  cameraName: string | null;
  temperatureC: number | null;
  pressureInHg: number | null;
  /** The camera clock as printed on the frame (floating, like cameraTimeRaw). */
  time: string | null;
  nameMatches: boolean | null;
}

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

export interface Species {
  id: string;
  commonName: string;
  scientificName: string | null;
  /** Hint only: tagging it suggests keeping a backup of the video. */
  rare: boolean;
  /** Set when it was added from the reference list: its TaiCOL id and the GBIF key it will be exported with. */
  taicolId?: string | null;
  gbifKey?: number | null;
  usageCount: number;
}

/** One entry of the species reference list (TaiCOL), as the search returns it. */
export interface TaxonHit {
  id: string;
  taicolId: string;
  gbifKey: number | null;
  rank: "Species" | "Subspecies";
  scientificName: string;
  author: string | null;
  commonNameZh: string | null;
  aliases: string[];
  className: string | null;
  orderName: string | null;
  familyName: string | null;
  isEndemic: boolean;
  protectedLevel: string | null;
  iucn: string | null;
  matchedOn: "common" | "alias" | "scientific";
}

/** A GBIF name a person can pick as a species' key. */
export interface GbifCandidate {
  key: number;
  scientificName: string;
  rank: string | null;
  status: string | null;
  family: string | null;
}

export type ObservationType = "animal" | "human" | "vehicle" | "blank" | "unknown" | "unclassified";

export interface Observation {
  id: string;
  type: ObservationType;
  speciesId: string | null;
  speciesName: string | null;
  scientificName: string | null;
  count: number | null;
  lifeStage: "adult" | "subadult" | "juvenile" | null;
  sex: "female" | "male" | null;
  behavior: string | null;
  comments: string | null;
  updatedAt: string;
  taggedBy: string | null;
}

export interface ObservationInput {
  type: ObservationType;
  speciesId?: string | null;
  count?: number | null;
  lifeStage?: Observation["lifeStage"];
  sex?: Observation["sex"];
  behavior?: string | null;
  comments?: string | null;
}

export interface EventRow {
  id: string;
  /** The batch (SD card) the event belongs to; events never span two batches. Null only for media that never had one. */
  batchId: string | null;
  startAt: string;
  endAt: string;
  media: Array<{
    id: string;
    filename: string;
    type: "VIDEO" | "PHOTO";
    hasThumb: boolean;
    /** The 720p copy exists; otherwise the player falls back to the (large) original. */
    hasProxy: boolean;
    durationSec: number | null;
    /** The original was copied to the key-video backup folder. */
    backedUp: boolean;
    /** 1-5 stars, null = not rated. */
    rating: number | null;
    note: string | null;
  }>;
  /** A person flagged this event as a key video: its originals are copied by `backup-videos`. */
  keepBackup: boolean;
  observations: Observation[];
}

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

export class ApiError extends Error {
  /** Extra detail some errors carry (e.g. export problems). */
  issues?: ExportIssue[];
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Called when a request that needs a session comes back 401 (expired or signed out elsewhere).
let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // Wrong credentials on the login form are a normal 401, not an expired session.
    if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/me") onUnauthorized();
    throw new ApiError(res.status, body?.message ?? body?.error ?? `HTTP ${res.status}`);
  }
  return body as T;
}

/** POST JSON, expect a file back. Errors come back as JSON like everywhere else. */
async function download(path: string, body: unknown): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    const err = await res.json().catch(() => null);
    const e = new ApiError(res.status, err?.message ?? `HTTP ${res.status}`);
    e.issues = err?.issues;
    throw e;
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/i.exec(disposition)?.[1];
  return { blob: await res.blob(), filename: star ? decodeURIComponent(star) : (plain ?? "download.zip") };
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export type UploadResult =
  | { status: "imported"; mediaId: string; timeStatus: string; issues: string[] }
  | { status: "duplicate" }
  | { status: "failed"; error: string };

/**
 * Send one file as raw bytes. XMLHttpRequest rather than fetch because only XHR reports upload progress.
 * `signal` aborts the request (used by the cancel button).
 */
function uploadFile(
  batchId: string,
  file: File,
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const qs = new URLSearchParams({ name: file.name, lastModified: String(file.lastModified) });
    xhr.open("PUT", `/api/import-batches/${batchId}/files?${qs}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
    xhr.onload = () => {
      let body: { message?: string; error?: string } | UploadResult | null = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as UploadResult);
      if (xhr.status === 401) onUnauthorized();
      const msg = (body as { message?: string; error?: string } | null)?.message ?? `HTTP ${xhr.status}`;
      reject(new ApiError(xhr.status, msg));
    };
    xhr.onerror = () => reject(new ApiError(0, "網路中斷或無法連線到伺服器"));
    xhr.onabort = () => reject(new ApiError(0, "已取消"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export type InboxStatus = "PENDING_ASSIGN" | "ASSIGNED" | "PROCESSING" | "REVIEW";

export interface InboxBatch {
  id: string;
  status: InboxStatus;
  /** Second-level folder name; null = files lying directly in the project folder. */
  folder: string | null;
  createdAt: string;
  fileCount: number;
  totalBytes: number;
  mtimeFrom: string | null;
  mtimeTo: string | null;
  /** Files still being copied (size or time still changing). */
  copying: number;
  progress: { done: number; total: number; imported: number; duplicate: number; failed: number };
  deploymentId: string | null;
  camera: string | null;
  locationName: string | null;
}

export interface InboxResponse {
  scan: { scannedAt: string; warnings: string[] } | null;
  /** Estimated bytes waiting to upload to the cloud; null when the worker does not measure it. */
  sync: { measuredAt: string; pendingBytes: number; thresholdBytes: number; paused: boolean } | null;
  batches: InboxBatch[];
  /** Per deployment: when its previous card was collected (YYYY-MM-DD) and what that batch is called. */
  previous: Record<string, { retrievedOn: string; name: string | null }>;
}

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

export const api = {
  login: (email: string, password: string) => request<MeResponse>("/api/auth/login", json("POST", { email, password })),
  logout: () => request<{ ok: true }>("/api/auth/logout", json("POST")),
  me: () => request<MeResponse>("/api/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password", json("POST", { currentPassword, newPassword })),
  members: (projectId: string) => request<Member[]>(`/api/projects/${projectId}/members`),
  /** `newAccount` creates the account too (initial password required); omit it to add an existing account. */
  addMember: (projectId: string, email: string, role: Role, newAccount?: { password: string; name?: string }) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members`, json("POST", { email, role, ...newAccount })),
  createProject: (name: string, description: string) =>
    request<{ id: string }>("/api/projects", json("POST", { name, description })),
  updateProject: (id: string, name: string, description: string) =>
    request<{ ok: true }>(`/api/projects/${id}`, json("PATCH", { name, description })),
  deleteProject: (id: string) => request<{ ok: true }>(`/api/projects/${id}`, json("DELETE")),
  searchMedia: (projectId: string, f: SearchFilters, offset = 0, limit = 48) => {
    const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<SearchResult>(`/api/projects/${projectId}/media?${qs}`);
  },
  dashboard: () => request<DashboardOverview>(`/api/dashboard?tz=${encodeURIComponent(browserTz())}`),
  projectDashboard: (projectId: string) =>
    request<ProjectDashboard>(`/api/projects/${projectId}/dashboard?tz=${encodeURIComponent(browserTz())}`),
  stats: (projectId: string, f: StatsFilters) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "") qs.set(k, String(v));
    return request<ProjectStats>(`/api/projects/${projectId}/stats?${qs}`);
  },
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
  annotateMedia: (mediaId: string, patch: { rating?: number | null; note?: string | null }) =>
    request<{ rating: number | null; note: string | null }>(`/api/media/${mediaId}/annotation`, json("PATCH", patch)),
  markEventsBlank: (deploymentId: string, eventIds: string[]) =>
    request<{ marked: number; skipped: number; notFound: number }>(
      `/api/deployments/${deploymentId}/events/mark-blank`,
      json("POST", { eventIds }),
    ),
  users: () => request<UserRow[]>("/api/users"),
  createUser: (email: string, password: string, name: string) =>
    request<{ id: string }>("/api/users", json("POST", { email, password, name: name || undefined })),
  updateUser: (id: string, patch: { name?: string; disabled?: boolean; isSuperuser?: boolean }) =>
    request<{ ok: true }>(`/api/users/${id}`, json("PATCH", patch)),
  resetUserPassword: (id: string, password: string) =>
    request<{ ok: true }>(`/api/users/${id}/password`, json("POST", { password })),
  inbox: (projectId: string) => request<InboxResponse>(`/api/projects/${projectId}/inbox`),
  assignInboxBatch: (batchId: string, deploymentId: string, retrievedOn?: string) =>
    request<{ ok: true }>(`/api/import-batches/${batchId}/assign`, json("POST", { deploymentId, retrievedOn })),
  startImport: (deploymentId: string, retrievedOn?: string) =>
    request<{ batchId: string }>(`/api/deployments/${deploymentId}/import-batches`, json("POST", { retrievedOn })),
  finishImport: (batchId: string) =>
    request<{ imported: number; suspect: number }>(`/api/import-batches/${batchId}/finish`, json("POST")),
  uploadFile,
  setMemberRole: (projectId: string, userId: string, role: Role) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members/${userId}`, json("PATCH", { role })),
  removeMember: (projectId: string, userId: string) =>
    request<{ ok: true }>(`/api/projects/${projectId}/members/${userId}`, json("DELETE")),
  deployments: () => request<DeploymentSummary[]>("/api/deployments"),
  batches: (projectId: string) => request<{ batches: ProjectBatch[] }>(`/api/projects/${projectId}/batches`),
  updateBatch: (id: string, body: { name?: string; retrievedOn?: string }) =>
    request<BatchState>(`/api/batches/${id}`, json("PATCH", body)),
  /** complete -> archive -> reopen (reopen is also the unlock of an archived batch). */
  batchAction: (id: string, action: "complete" | "archive" | "reopen") =>
    request<BatchState>(`/api/batches/${id}/${action}`, { method: "POST" }),
  media: (deploymentId: string, batchId = "") =>
    request<{ timezone: string; media: MediaRow[] }>(
      `/api/deployments/${deploymentId}/media${batchId ? `?batchId=${batchId}` : ""}`,
    ),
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
  cameras: (projectId: string) => request<Camera[]>(`/api/projects/${projectId}/cameras`),
  addCamera: (projectId: string, body: CameraInput) =>
    request<Camera>(`/api/projects/${projectId}/cameras`, json("POST", body)),
  updateCamera: (id: string, body: CameraInput) => request<{ ok: true }>(`/api/cameras/${id}`, json("PATCH", body)),
  deleteCamera: (id: string) => request<{ ok: true }>(`/api/cameras/${id}`, json("DELETE")),
  addDeployment: (projectId: string, body: DeploymentInput) =>
    request<{ id: string }>(`/api/projects/${projectId}/deployments`, json("POST", body)),
  updateDeployment: (id: string, body: DeploymentInput) =>
    request<{ ok: true; recomputed: number }>(`/api/deployments/${id}`, json("PATCH", body)),
  deleteDeployment: (id: string) => request<{ ok: true }>(`/api/deployments/${id}`, json("DELETE")),
  species: (projectId: string) => request<Species[]>(`/api/projects/${projectId}/species`),
  addSpecies: (projectId: string, commonName: string, scientificName?: string | null, rare = false) =>
    request<Species>(`/api/projects/${projectId}/species`, json("POST", { commonName, scientificName: scientificName || null, rare })),
  taxaSearch: (q: string, limit = 10, signal?: AbortSignal) =>
    request<{ items: TaxonHit[] }>(`/api/taxa/search?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  taxaInfo: () => request<{ count: number; sourceVersion: string | null; importedAt: string | null }>("/api/taxa/info"),
  addSpeciesFromCatalog: (projectId: string, taicolId: string, rare = false) =>
    request<Species>(`/api/projects/${projectId}/species/from-catalog`, json("POST", { taicolId, rare })),
  linkSpecies: (id: string, taicolId: string) =>
    request<Species & { scientificNameChanged: boolean }>(`/api/species/${id}/link-catalog`, json("POST", { taicolId })),
  unlinkSpecies: (id: string) => request<Species>(`/api/species/${id}/link-catalog`, json("DELETE")),
  linkSpeciesExact: (projectId: string) =>
    request<{ linked: Array<{ id: string; commonName: string; scientificName: string }>; skipped: number }>(
      `/api/projects/${projectId}/species/link-exact`,
      json("POST", {}),
    ),
  gbifCandidates: (name: string) =>
    request<{ items: GbifCandidate[] }>(`/api/gbif/candidates?name=${encodeURIComponent(name)}`),
  setGbifKey: (id: string, gbifKey: number | string | null) =>
    request<Species & { checked: { name: string | null; rank: string | null; status: string | null; followedSynonym: boolean } | null }>(
      `/api/species/${id}/gbif-key`,
      json("PUT", { gbifKey }),
    ),
  updateSpecies: (id: string, commonName: string, scientificName?: string | null, rare?: boolean) =>
    request<{ ok: true }>(`/api/species/${id}`, json("PATCH", { commonName, scientificName: scientificName || null, ...(rare === undefined ? {} : { rare }) })),
  setKeepBackup: (eventId: string, keep: boolean) =>
    request<{ keepBackup: boolean }>(`/api/events/${eventId}/keep-backup`, json("PUT", { keep })),
  deleteSpecies: (id: string) => request<{ ok: true }>(`/api/species/${id}`, json("DELETE")),
  events: (deploymentId: string, batchId = "") =>
    request<{ timezone: string; events: EventRow[] }>(
      `/api/deployments/${deploymentId}/events${batchId ? `?batchId=${batchId}` : ""}`,
    ),
  addObservation: (eventId: string, body: ObservationInput) =>
    request<Observation>(`/api/events/${eventId}/observations`, json("POST", body)),
  updateObservation: (id: string, body: ObservationInput) =>
    request<Observation>(`/api/observations/${id}`, json("PATCH", body)),
  deleteObservation: (id: string) => request<{ ok: true }>(`/api/observations/${id}`, json("DELETE")),
  exportCheck: (projectId: string, opts: ExportOptions) =>
    request<ExportCheck>(`/api/projects/${projectId}/export/camtrap-dp/check`, json("POST", opts)),
  exportZip: (projectId: string, opts: ExportOptions) =>
    download(`/api/projects/${projectId}/export/camtrap-dp.zip`, opts),
  /** The untouched original (large, may use codecs browsers dislike). */
  streamUrl: (mediaId: string) => `/api/media/${mediaId}/stream`,
  /** 720p H.264/AAC browsing copy. */
  proxyUrl: (mediaId: string) => `/api/media/${mediaId}/proxy`,
  thumbUrl: (mediaId: string) => `/api/media/${mediaId}/thumb`,
};
