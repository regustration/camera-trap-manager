<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from "vue";
import { useRoute, useRouter } from "vue-router";
import { buildPath, parsePath, type RouteState } from "@/lib/routes";
import {
  ApiError,
  api,
  setUnauthorizedHandler,
  type CorrectionRow,
  type DeploymentSummary,
  type EventCard,
  type EventRow,
  type MeResponse,
  type MediaRow,
  type PlayableMedia,
  type ProjectBatch,
  type RecoveryItem,
  type Species,
} from "@/api";
import BatchesPanel from "@/components/upload/BatchesPanel.vue";
import type { BatchAction } from "@/components/upload/BatchBar.vue";
import CorrectionList from "@/components/tagging/CorrectionList.vue";
const CorrectionPanel = defineAsyncComponent(() => import("@/components/tagging/CorrectionPanel.vue"));
const NameMismatchPanel = defineAsyncComponent(() => import("@/components/tagging/NameMismatchPanel.vue"));
const OverlayValuesPanel = defineAsyncComponent(() => import("@/components/tagging/OverlayValuesPanel.vue"));
import EventsView from "@/components/tagging/EventsView.vue";
import ExportPanel from "@/components/analysis/ExportPanel.vue";
const EventSheetPanel = defineAsyncComponent(() => import("@/components/analysis/EventSheetPanel.vue"));
const InboxPanel = defineAsyncComponent(() => import("@/components/upload/InboxPanel.vue"));
const ManagePanel = defineAsyncComponent(() => import("@/components/manage/ManagePanel.vue"));
import MediaTable from "@/components/tagging/MediaTable.vue";
const SegmentedChoice = defineAsyncComponent(() => import("@/components/shared/SegmentedChoice.vue"));
const MapView = defineAsyncComponent(() => import("@/components/manage/MapView.vue"));
import OverviewView from "@/components/project/OverviewView.vue";
import ProjectDashboard from "@/components/project/ProjectDashboard.vue";
const SearchView = defineAsyncComponent(() => import("@/components/analysis/SearchView.vue"));
const ScopeBar = defineAsyncComponent(() => import("@/components/layout/ScopeBar.vue"));
const BatchPicker = defineAsyncComponent(() => import("@/components/tagging/BatchPicker.vue"));
const TaggingBar = defineAsyncComponent(() => import("@/components/tagging/TaggingBar.vue"));
const StatsView = defineAsyncComponent(() => import("@/components/analysis/StatsView.vue"));
const ReportView = defineAsyncComponent(() => import("@/components/analysis/ReportView.vue"));
import Sidebar, { type PageKey } from "@/components/layout/Sidebar.vue";
const SpeciesPanel = defineAsyncComponent(() => import("@/components/species/SpeciesPanel.vue"));
import TagPanel from "@/components/tagging/TagPanel.vue";
const UploadPanel = defineAsyncComponent(() => import("@/components/upload/UploadPanel.vue"));
import VideoDialog from "@/components/tagging/VideoDialog.vue";
import { ROLE_LABEL, canEditRole, canUseImport, isAdminRole, isProcessing, overlayMismatches } from "@/lib/format";
import { ALL_BATCHES, batchTitle, batchesOf, defaultBatchId, lockedBatchIds, resolveReviewTarget, validBatchId } from "@/lib/batches";
import { toast } from "@/lib/toast";
import { askConfirm } from "@/lib/confirm";
import { restore } from "@/lib/viewMemory";
import { createLatest } from "@/lib/latest";
import { confirmLeave, dirtyDrafts } from "@/lib/leaveGuard";
import { neighbour, nextUntagged, nextUntaggedInBatch } from "@/lib/tagging/tagging";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

type Filter = "ALL" | "SUSPECT" | "CORRECTED" | "OK" | "NAME_MISMATCH";
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "SUSPECT", label: "可疑" },
  { key: "CORRECTED", label: "已校正" },
  { key: "OK", label: "正常" },
  { key: "NAME_MISMATCH", label: "相機名稱不符" },
];

type View = "overview" | "dashboard" | "files" | "events" | "search" | "stats" | "map" | "report";
type Panel = "members" | "species" | "export" | "manage" | "projects" | "upload" | "inbox" | "trips" | "batches" | "users" | "settings" | null;

// Naive UI controls other than the provider load with the screen that uses them, to keep the entry small.
const ConfirmDialog = defineAsyncComponent(() => import("@/components/shared/ConfirmDialog.vue"));
const ToastHost = defineAsyncComponent(() => import("@/components/shared/ToastHost.vue")); // toasts queue until it has loaded
const LoginView = defineAsyncComponent(() => import("@/components/layout/LoginView.vue"));
const AccountPanel = defineAsyncComponent(() => import("@/components/layout/AccountPanel.vue"));
const TripsPanel = defineAsyncComponent(() => import("@/components/trips/TripsPanel.vue"));
type TripsTab = "plan" | "import" | "history";
const MembersPanel = defineAsyncComponent(() => import("@/components/project/MembersPanel.vue"));
const ProjectsPanel = defineAsyncComponent(() => import("@/components/project/ProjectsPanel.vue"));
const UsersPanel = defineAsyncComponent(() => import("@/components/project/UsersPanel.vue"));
const AppearancePanel = defineAsyncComponent(() => import("@/components/layout/AppearancePanel.vue"));

const me = ref<MeResponse | null>(null);
const booting = ref(true);
const sessionNote = ref<string | null>(null);

const deployments = ref<DeploymentSummary[]>([]);
const deploymentId = ref<string>("");
const tz = ref("UTC");
const media = ref<MediaRow[]>([]);
const corrections = ref<CorrectionRow[]>([]);
const events = ref<EventRow[]>([]);
// Batches (one SD card of one camera) of the active project, and which one the files / events pages show ("" = all).
const batches = ref<ProjectBatch[]>([]);
const batchId = ref<string>(ALL_BATCHES);
let pickDefaultBatch = false; // set when the deployment changes: the next load opens that deployment's default batch
let wantBatch: string | null = null; // a batch to open together with a deployment change (from the batch page)
const species = ref<Species[]>([]);
const filter = ref<Filter>("ALL");
const view = ref<View>("overview"); // home: all projects at a glance
const panel = ref<Panel>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const playing = ref<PlayableMedia | null>(null);
const correcting = ref<MediaRow | null>(null);
const tagging = ref<EventRow | null>(null);
const showAccount = ref(false);

// The project is chosen explicitly (sidebar switcher); a project may have no deployment yet.
const PROJECT_KEY = "ctm.projectId";
const DEPLOYMENT_KEY = "ctm.deploymentByProject";
const activeProjectId = ref(localStorage.getItem(PROJECT_KEY) ?? "");
const lastDeployment: Record<string, string> = (() => {
  try {
    return JSON.parse(localStorage.getItem(DEPLOYMENT_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
})();

const current = computed(() => deployments.value.find((d) => d.id === deploymentId.value) ?? null);
const deploymentBatches = computed(() => batchesOf(batches.value, deploymentId.value));
const currentBatch = computed(() => deploymentBatches.value.find((b) => b.id === batchId.value) ?? null);
// Archived batches are locked: their events and files cannot be tagged or corrected until unlocked.
const lockedIds = computed(() => lockedBatchIds(deploymentBatches.value));
// With several batches listed together the files table says which card each file is from.
const batchNames = computed(() =>
  !batchId.value && deploymentBatches.value.length > 1 ? new Map(deploymentBatches.value.map((b) => [b.id, batchTitle(b)])) : null,
);
const currentLocked = computed(() => currentBatch.value?.curation === "ARCHIVED");
const taggingLocked = computed(() => !!tagging.value?.batchId && lockedIds.value.has(tagging.value.batchId));
const projectId = computed(() => activeProjectId.value);
const activeProject = computed(() => me.value?.projects.find((p) => p.id === activeProjectId.value) ?? null);
const projectDeployments = computed(() => deployments.value.filter((d) => d.projectId === projectId.value));
const role = computed(() => activeProject.value?.role ?? current.value?.role);
const canEdit = computed(() => canEditRole(role.value));
const isAdmin = computed(() => isAdminRole(role.value));
// Inbox and web upload: project administrators, and only on a server that runs them (a public server does not).
const canInbox = computed(() => !!me.value?.capabilities.inbox && canUseImport(role.value));
const canUpload = computed(() => !!me.value?.capabilities.upload && canUseImport(role.value));
const deploymentLabel = computed(() =>
  current.value ? `${current.value.cameraName}${current.value.locationName ? ` · ${current.value.locationName}` : ""}` : "",
);
// Camera-name mismatches: every file the strip's name disagrees on. (An older version let each browser hide them; that
// setting is no longer used and is removed.)
localStorage.removeItem("nameMismatchDismissed");
const nameMismatchRows = computed(() => overlayMismatches(media.value));
const nameMismatchCount = computed(() => nameMismatchRows.value.length);
/** Store the registered camera name on files whose name the OCR misread (after asking: it replaces what was read). */
async function correctNameMismatch(rows: Array<{ id: string; overlay: { cameraName: string | null } }>) {
  const registered = current.value?.cameraOverlayName;
  if (!rows.length || !registered) return;
  const read = [...new Set(rows.map((r) => r.overlay.cameraName ?? "—"))].join("、");
  const ok = await askConfirm({
    title: `把 ${rows.length} 個檔案的相機名稱改成 ${registered}？`,
    message: [
      `目前讀到的是 ${read}。`,
      "只有確定這些影片就是這台相機拍的、純粹是文字辨識錯誤時才改。如果是 SD 卡放錯布設，請不要改。",
      "改完之後不再列為「相機名稱不符」。原始辨識文字會保留。",
    ],
    confirmLabel: "改成登錄的名稱",
  });
  if (!ok) return;
  await run(async () => {
    const r = await api.correctOverlayName(deploymentId.value, rows.map((m) => m.id));
    toast(`已把 ${r.updated} 個檔案的相機名稱改成 ${r.name}`);
    await afterNameCorrected();
  });
}
async function afterNameCorrected() {
  await loadDeployment();
  if (filter.value === "NAME_MISMATCH" && !nameMismatchCount.value) filter.value = "ALL";
}
const counts = computed(() => ({
  ALL: media.value.length,
  SUSPECT: media.value.filter((m) => m.timeStatus === "SUSPECT").length,
  CORRECTED: media.value.filter((m) => m.timeStatus === "CORRECTED").length,
  OK: media.value.filter((m) => m.timeStatus === "OK").length,
  NAME_MISMATCH: nameMismatchCount.value,
}));
/** "" = any, "none" = not rated, "1".."3" = at least that many stars. */
const ratingFilter = ref("");
const ratingOptions = [
  { value: "", label: "全部" },
  ...[1, 2, 3].map((n) => ({ value: String(n), label: n === 3 ? "3 星" : `${n} 星以上` })),
  { value: "none", label: "未評星" },
];
/** On a narrow window the files table shows thumbnail + time only; this opens the full wide table (scrolls sideways). */
const fullTable = ref(false);
const rows = computed(() => {
  let list =
    filter.value === "ALL"
      ? media.value
      : filter.value === "NAME_MISMATCH"
        ? nameMismatchRows.value
        : media.value.filter((m) => m.timeStatus === filter.value);
  if (ratingFilter.value === "none") list = list.filter((m) => !m.rating);
  else if (ratingFilter.value) list = list.filter((m) => (m.rating ?? 0) >= Number(ratingFilter.value));
  return list;
});
/** What the files list says when it has no rows: nothing in the batch, no suspect file left, or filters hid them all. */
const emptyFiles = computed(() => {
  if (rows.value.length) return null;
  if (!media.value.length) return { message: currentBatch.value ? "這個批次還沒有檔案。" : "這個布設還沒有檔案。", action: "" };
  if (filter.value === "SUSPECT" && !ratingFilter.value)
    return { message: "這個批次目前沒有時間可疑的檔案。", action: "查看本批全部檔案" };
  return { message: "沒有符合目前條件的檔案。", action: "清除篩選" };
});
function clearFileFilters() {
  filter.value = "ALL";
  ratingFilter.value = "";
}
/** The observations of the event each file belongs to, so the files list can show the species next to a file. */
const observationsByMedia = computed(() => {
  const map = new Map<string, EventRow["observations"]>();
  for (const e of events.value) for (const m of e.media) map.set(m.id, e.observations);
  return map;
});
/** The event of the file on screen, so the video dialog can use the tagging player and its stars / note / backup tools.
 *  Null = plain playback (a search hit from another deployment, or a file that is in no event). */
const playingEvent = computed(() => {
  const id = playing.value?.id;
  return id ? (events.value.find((e) => e.media.some((m) => m.id === id)) ?? null) : null;
});
/** The row shown as selected: the file being played, and for a moment after the dialog closes. */
const HIGHLIGHT_LINGER_MS = 800;
const highlightId = ref<string | null>(null);
let highlightTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => playing.value?.id ?? null,
  (id) => {
    clearTimeout(highlightTimer);
    if (id) highlightId.value = id; // also when stepping to the previous / next file
    else highlightTimer = setTimeout(() => (highlightId.value = null), HIGHLIGHT_LINGER_MS);
  },
);
onBeforeUnmount(() => clearTimeout(highlightTimer));
/** Previous / next in the video dialog follow the files list as it is on screen (filters included). */
const playingList = computed(() => (view.value === "files" ? rows.value : undefined));
const playingReadonly = computed(
  () => !canEdit.value || !!(playingEvent.value?.batchId && lockedIds.value.has(playingEvent.value.batchId)),
);
/** After the dialog saved something: refresh the lists without the loading state, so the dialog stays as it is. */
async function refreshQuiet() {
  const key = scopeKey();
  if (loadedKey !== key) return; // nothing of this scope is on screen to refresh
  try {
    const [m, e] = await Promise.all([
      api.media(deploymentId.value, batchId.value),
      api.events(deploymentId.value, batchId.value),
    ]);
    if (scopeKey() !== key) return; // the scope moved on while this was on its way
    media.value = m.media;
    events.value = e.events;
  } catch {
    /* the next normal reload shows it */
  }
}
const processingCount = computed(() => media.value.filter((m) => isProcessing(m.status)).length);
const failedCount = computed(() => media.value.filter((m) => m.status === "FAILED").length);
const untaggedEvents = computed(
  () => events.value.filter((e) => !e.observations.some((o) => o.type !== "unclassified")).length,
);

// While the worker is still making thumbnails/proxies, refresh the list every few seconds.
const REFRESH_MS = 5000;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
watch(processingCount, (n) => {
  clearInterval(refreshTimer);
  refreshTimer = undefined;
  if (n > 0 && me.value) {
    refreshTimer = setInterval(() => {
      // Do not rebuild the list under an open form or a playing video.
      if (!correcting.value && !tagging.value && !playing.value) void run(loadDeployment);
    }, REFRESH_MS);
  }
});
onBeforeUnmount(() => clearInterval(refreshTimer));

function clearData() {
  deployments.value = [];
  deploymentId.value = "";
  media.value = [];
  corrections.value = [];
  events.value = [];
  batches.value = [];
  batchId.value = ALL_BATCHES;
  species.value = [];
  correcting.value = null;
  tagging.value = null;
  playing.value = null;
  panel.value = null;
  showAccount.value = false;
  focusProjectId.value = "";
  activeProjectId.value = localStorage.getItem(PROJECT_KEY) ?? "";
  error.value = null;
}

// A 401 from any data request means the session ended: back to the login form.
setUnauthorizedHandler(() => {
  if (!me.value) return;
  me.value = null;
  clearData();
  sessionNote.value = "登入已過期，請重新登入。";
});

/** The deployment to show when a project opens: the one used there last time, else its first. */
function deploymentFor(pid: string): string {
  const mine = deployments.value.filter((d) => d.projectId === pid);
  return mine.find((d) => d.id === lastDeployment[pid])?.id ?? mine[0]?.id ?? "";
}

async function loadDeployments() {
  deployments.value = await api.deployments();
  const projects = me.value?.projects ?? [];
  // Keep the chosen project while it still exists; otherwise fall back to the first one.
  if (!projects.some((p) => p.id === activeProjectId.value)) activeProjectId.value = projects[0]?.id ?? "";
  const mine = deployments.value.filter((d) => d.projectId === activeProjectId.value);
  if (!mine.some((d) => d.id === deploymentId.value)) deploymentId.value = deploymentFor(activeProjectId.value);
}

/** Switch project from the sidebar: the project's own last deployment opens, pages that belong to the old one close. */
function switchProject(id: string) {
  if (id === activeProjectId.value) return;
  tagging.value = null;
  correcting.value = null;
  tagNote.value = null;
  deploymentLoad.invalidate(); // whatever the old project still has on its way is not for this one
  loadedKey = null;
  activeProjectId.value = id;
  const next = deploymentFor(id);
  if (panel.value === "members") membersProjectId.value = id;
  else if (!["manage", "species", "export", "projects", "settings"].includes(panel.value ?? "")) panel.value = null;
  showAccount.value = false;
  if (next !== deploymentId.value) deploymentId.value = next; // the watcher loads it
  else void run(loadDeployment);
}

/** How many deployment loads are running: the address stays as it was until the page has settled (see the address bar section). */
const loadingCount = ref(0);
async function loadDeployment() {
  loadingCount.value++;
  try {
    await loadDeploymentNow();
  } finally {
    loadingCount.value--;
    showPendingEvent();
  }
}
/**
 * Each load takes a ticket and remembers the project, deployment and batch it was for. An answer that arrives after a newer
 * load began, or after the person moved to another project, deployment or batch, is dropped whole: rows, numbers, errors.
 * Files, events and corrections are fetched only for the pages that show them (files, events); the other pages need the
 * batch list alone, so a project page does not pull a whole batch of files.
 */
const deploymentLoad = createLatest();
const targetLoad = createLatest();
const routeLoad = createLatest();
const TARGET_CANCELLED = "已取消原本的切換";
function showTargetError(message: string) {
  if (message !== TARGET_CANCELLED) toast(message, "error");
}
let preparedDeployment = "";
let loadedKey: string | null = null; // "deployment:batch" the media / events on screen belong to
const scopeKey = () => `${deploymentId.value}:${batchId.value}`;
async function ensureData() {
  if (needsData.value && loadedKey !== scopeKey() && deploymentId.value) await run(loadDeployment);
}
async function loadDeploymentNow() {
  const ticket = deploymentLoad.begin();
  const projectAtStart = activeProjectId.value;
  const deploymentAtStart = deploymentId.value;
  const stale = () => !deploymentLoad.isCurrent(ticket) || activeProjectId.value !== projectAtStart || deploymentId.value !== deploymentAtStart;
  if (!deploymentAtStart) {
    // The last deployment was deleted: do not leave its rows on screen.
    media.value = [];
    corrections.value = [];
    events.value = [];
    batches.value = [];
    batchId.value = ALL_BATCHES;
    loadedKey = null;
    return;
  }
  // Batches first: the chosen batch decides which media and events are fetched.
  const pid = current.value?.projectId;
  if (pid) {
    const fresh = await api.batches(pid).then((r) => r.batches).catch((err: unknown) => {
      if (stale()) return null;
      throw err;
    });
    if (!fresh) return;
    if (stale()) return;
    batches.value = fresh;
  }
  if (pendingBatch !== null) {
    batchId.value = pendingBatch; // from the address; kept by validBatchId while it belongs to the deployment
    pickDefaultBatch = false;
    pendingBatch = null;
  }
  batchId.value = pickDefaultBatch
    ? defaultBatchId(batches.value, deploymentId.value)
    : validBatchId(batches.value, deploymentId.value, batchId.value);
  pickDefaultBatch = false;
  if (!needsData.value) {
    media.value = [];
    corrections.value = [];
    events.value = [];
    loadedKey = null;
    return;
  }
  const batchAtStart = batchId.value;
  const [m, c, e] = await Promise.all([
    api.media(deploymentAtStart, batchAtStart),
    api.corrections(deploymentAtStart),
    api.events(deploymentAtStart, batchAtStart),
  ]).catch((err: unknown) => {
    if (stale() || batchId.value !== batchAtStart) return [null, null, null] as const;
    throw err;
  });
  if (!m || !c || !e) return;
  if (stale() || batchId.value !== batchAtStart) return;
  loadedKey = `${deploymentAtStart}:${batchAtStart}`;
  tz.value = m.timezone;
  media.value = m.media;
  corrections.value = c;
  events.value = e.events;
  // Keep an open tagging panel in step with the freshly loaded event.
  if (tagging.value) tagging.value = e.events.find((x) => x.id === tagging.value!.id) ?? null;
}

async function loadSpecies() {
  const pid = projectId.value;
  const list = pid ? await api.species(pid) : [];
  if (projectId.value === pid) species.value = list; // not for a project the person has already left
}

async function run(fn: () => Promise<void>) {
  const projectAtStart = activeProjectId.value;
  const deploymentAtStart = deploymentId.value;
  const pageAtStart = page.value;
  error.value = null;
  try {
    await fn();
  } catch (e) {
    if (projectAtStart !== activeProjectId.value || deploymentAtStart !== deploymentId.value || pageAtStart !== page.value) return;
    if (e instanceof ApiError && e.status === 401) return; // handled by the unauthorized handler
    error.value = (e as Error).message;
  }
}

async function enter(user: MeResponse) {
  me.value = user;
  sessionNote.value = null;
  loading.value = true;
  await run(loadDeployments);
  loading.value = false;
  await router.isReady();
  await applyRoute(parsePath(route.fullPath)); // opens the page the address asks for (a link, a reload)
  routeReady.value = true;
}

onMounted(async () => {
  try {
    await enter(await api.me());
  } catch {
    me.value = null; // not logged in (or API down: the login form shows the error on submit)
  } finally {
    booting.value = false;
  }
});

watch(deploymentId, (id) => {
  const d = deployments.value.find((x) => x.id === id);
  if (d) {
    if (d.projectId !== activeProjectId.value) activeProjectId.value = d.projectId; // e.g. opened from a map popup
    lastDeployment[d.projectId] = id;
    localStorage.setItem(DEPLOYMENT_KEY, JSON.stringify(lastDeployment));
  }
  if (preparedDeployment === id) {
    preparedDeployment = "";
    return;
  }
  tagNote.value = null;
  correcting.value = null;
  tagging.value = null;
  if (panel.value !== "manage") panel.value = null; // managing keeps its panel open while the selection moves
  filter.value = "ALL";
  if (wantBatch !== null) {
    batchId.value = wantBatch; // kept by validBatchId while it belongs to the deployment
    pickDefaultBatch = false;
    wantBatch = null;
  } else pickDefaultBatch = true;
  void run(loadDeployment);
});
watch(projectId, (id) => {
  if (id) localStorage.setItem(PROJECT_KEY, id);
});
// The species list needs a session as well as a project: logging in does not change a remembered project, so both are watched.
watch(
  () => (me.value ? projectId.value : ""),
  (id) => {
    if (id) void run(loadSpecies);
    else species.value = [];
  },
);
watch(
  () => [activeProject.value?.name, view.value, panel.value, showAccount.value] as const,
  () => {
    const name = activeProject.value?.name;
    document.title = name ? `${name} · ${pageTitle.value} · 自動相機影片管理` : "自動相機影片管理";
  },
);

/** The sidebar's batch picker: show one SD card (or all of them) on the files and events pages. */
async function selectBatch(id: string) {
  if (id === batchId.value) return;
  if (!(await confirmLeave())) return;
  const why = await openTarget(deploymentId.value, id, page.value);
  if (why) showTargetError(why);
}

/** From the batch page: open that batch (its deployment too) on the events page. */
async function openBatch(b: ProjectBatch) {
  if (!(await confirmLeave())) return;
  const why = await openTarget(b.deploymentId, b.id, "events");
  if (why) return showTargetError(why);
  await goFirstUntagged();
}

/** Mark the open batch completed / archived, or reopen (unlock) it. */
const batchBusy = ref(false);
const BATCH_DONE: Record<BatchAction, string> = {
  complete: "已標記為完成。確認沒問題後可以歸檔。",
  archive: "已歸檔，標記與時間校正已鎖定。",
  reopen: "已重新開啟，可以繼續標記。",
};
async function actOnBatch(action: BatchAction) {
  const b = currentBatch.value;
  if (!b || batchBusy.value) return;
  batchBusy.value = true;
  await run(async () => {
    try {
      await api.batchAction(b.id, action);
      tagNote.value = `${b.cameraName} ${batchTitle(b)}：${BATCH_DONE[action]}`;
    } finally {
      await loadDeployment(); // also when someone else moved it first: show what it is now
    }
  });
  batchBusy.value = false;
}

// ---- 回收管理 tabs. 批次整理 lives inside it as 歷史批次 (its old address still opens that tab).
const tripsSection = ref<"plan" | "import">("plan");
const tripsTab = computed<TripsTab>(() => (panel.value === "batches" ? "history" : tripsSection.value));
function onTripsTab(t: TripsTab) {
  if (t === "history") return go("batches");
  tripsSection.value = t;
  go("trips");
}
/** The inspection an upload was started from (its day pre-fills the collection day and the link is made with the batch). */
const uploadVisit = ref<{ id: string; deploymentId: string; day: string | null; label: string; retryBatchId: string | null } | null>(null);
/** Bumped for every new card so the upload panel starts from nothing (no visit, no batch, no earlier file list). */
const uploadRound = ref(0);
function onUploadNewCard() {
  uploadVisit.value = null;
  uploadRound.value++;
}
async function startVisitImport(v: RecoveryItem) {
  const why = await openTarget(v.deploymentId, "", "upload");
  if (why) {
    showTargetError(why);
    return;
  }
  uploadRound.value++;
  uploadVisit.value = { id: v.id, deploymentId: v.deploymentId, day: v.actualOn, label: `${v.cameraName}${v.actualOn ? ` · ${v.actualOn} 回收` : ""}`, retryBatchId: v.importBatch?.id ?? null };
}
// Only leaving the upload page drops the card's context: moving to another deployment on the way in (which resets
// the panel for a moment) must not, or the upload would silently lose its visit and start an unlinked batch.
watch(panel, (p, was) => {
  if (was === "upload" && p !== "upload") uploadVisit.value = null;
});
// The visit belongs to one deployment: choosing another on the upload page must not carry it along.
watch(deploymentId, (id) => {
  if (uploadVisit.value && uploadVisit.value.deploymentId !== id) {
    uploadVisit.value = null;
    uploadRound.value++;
  }
});

// ---- 開始標記: the batch picker first, then the focused tagging workspace.
const pickerOpen = ref(false);
const pickerLoading = ref(false);
const pickerError = ref<string | null>(null);
const pickerLoad = createLatest();
watch(pickerOpen, (open) => {
  if (!open) {
    pickerLoad.invalidate();
    pickerLoading.value = false;
  }
});
watch(activeProjectId, () => {
  pickerOpen.value = false;
  pickerLoad.invalidate();
  pickerLoading.value = false;
  pickerError.value = null;
});
const tagPanelRef = ref<InstanceType<typeof TagPanel> | null>(null);
const searchViewRef = ref<InstanceType<typeof SearchView> | null>(null);
const listOpen = ref(true);
const isFullscreen = ref(false);
onMounted(() => document.addEventListener("fullscreenchange", syncFullscreen));
onBeforeUnmount(() => document.removeEventListener("fullscreenchange", syncFullscreen));
function syncFullscreen() {
  isFullscreen.value = !!document.fullscreenElement;
}
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => toast("這個瀏覽器不能進入全螢幕。", "error"));
}

async function refreshPicker() {
  if (!pickerOpen.value) return;
  const pid = activeProjectId.value;
  const ticket = pickerLoad.begin();
  const current = () => pickerOpen.value && activeProjectId.value === pid && pickerLoad.isCurrent(ticket);
  pickerLoading.value = true;
  pickerError.value = null;
  try {
    const fresh = (await api.batches(pid)).batches;
    if (current()) batches.value = fresh;
  } catch (e) {
    if (current()) pickerError.value = `無法讀取批次：${(e as Error).message}`;
  } finally {
    if (current()) pickerLoading.value = false;
  }
}
/** 開始標記 always asks which batch first; it never opens the newest one by itself. */
async function startTagging() {
  if (!current.value) return toast("這個專案還沒有布設，先建立布設並匯入影片。", "error");
  pickerOpen.value = true;
  await refreshPicker();
}
/** Choosing the target is the moment something is thrown away (a tag draft, report text): one question here, none for opening the menu. */
async function pickBatch(b: ProjectBatch) {
  if (!(await confirmLeave())) {
    pickerOpen.value = true; // cancelled: the draft, the event and the page stay as they were
    return;
  }
  if (page.value === "search") searchViewRef.value?.rememberCurrentPosition();
  const why = await openTarget(b.deploymentId, b.id, "events");
  if (why) return showTargetError(why);
  await goFirstUntagged();
}
/** The first event of the chosen batch that still needs a tag; the list when everything is tagged. */
async function goFirstUntagged() {
  await nextTick();
  tagging.value = null;
  const first = nextUntaggedInBatch(events.value, null);
  if (first) showEvent(first);
  else tagNote.value = events.value.length ? "這一批的事件都標記完了。" : "這一批還沒有事件。";
}
async function exitTagging() {
  if (!(await confirmLeave())) return;
  tagging.value = null;
  tagNote.value = null;
  go(tagReturn === "events" ? "dashboard" : tagReturn);
}
async function switchBatchFromBar() {
  await startTagging(); // opening the menu keeps the draft; pickBatch asks once when a target is chosen
}
async function unlockFromPicker(b: ProjectBatch) {
  if (!(await askConfirm({ title: "解除歸檔？", message: [`${b.cameraName} ${batchTitle(b)} 會回到「整理中」，標記與校正可以再修改。`], confirmLabel: "解除歸檔" }))) return;
  try {
    await api.batchAction(b.id, "reopen");
    toast("已解除歸檔。", "ok");
  } catch (e) {
    toast((e as Error).message, "error");
  }
  await refreshPicker();
}

/** From an event card: open that event on the tagging page, inside its own batch. */
async function tagEventFromCard(card: EventCard) {
  const why = await openTarget(card.deploymentId, card.batchId ?? "", "events");
  if (why) return showTargetError(why);
  await nextTick();
  const ev = events.value.find((e) => e.id === card.id);
  if (ev) showEvent(ev);
  else toast("這個事件在批次裡找不到，可能剛被重新分組。已開啟該批次的事件清單。", "error");
}

async function afterChange() {
  correcting.value = null;
  await run(async () => {
    await Promise.all([loadDeployments(), loadDeployment()]);
  });
}

/** A camera or deployment was added/edited/deleted. `selectId` = switch to the new deployment. */
async function afterManage(selectId?: string) {
  await run(async () => {
    await loadDeployments();
    if (selectId && selectId !== deploymentId.value) deploymentId.value = selectId; // the watcher loads it
    else await loadDeployment();
    await loadSpecies();
  });
}

/** A project was created, renamed or deleted: refresh the project list, and remember a new one for the manage panel. */
const focusProjectId = ref("");
async function afterProjects(selectId?: string) {
  await run(async () => {
    me.value = await api.me();
    if (selectId) {
      focusProjectId.value = selectId;
      activeProjectId.value = selectId; // a project you just created is the one you want to work in
    } else if (!me.value.projects.some((p) => p.id === focusProjectId.value)) focusProjectId.value = "";
    await loadDeployments();
    await loadDeployment();
  });
}

/** After tagging: events and the species list (a new species may have been created). */
const afterTag = () => run(async () => void (await Promise.all([loadDeployment(), loadSpecies()])));

const tagNote = ref<string | null>(null);

const detailEl = ref<HTMLElement | null>(null);

// ---- the event list is as tall as the visible content area, and sticky
const listCol = ref<HTMLElement | null>(null);
const splitEl = ref<HTMLElement | null>(null);

/**
 * The visible content area: from where the column is on screen now (below the tabs at the top of the page, or
 * stuck near the top once the page scrolls) down to the bottom of the window. The main area is kept at least one
 * screen tall (see .split) so the sticky column always has room to stay put.
 * Recomputed on scroll, on resize and whenever the page changes size (a banner appearing above shifts the column).
 */
function fitListColumn() {
  const el = listCol.value;
  const split = splitEl.value;
  if (!el) return;
  if (getComputedStyle(el).position !== "sticky") {
    // narrow screens stack the list above the event instead
    el.style.removeProperty("--list-h");
    split?.style.removeProperty("min-height");
    return;
  }
  const gap = 8; // breathing room at the top and bottom edge of the window
  const top = Math.max(el.getBoundingClientRect().top, 0);
  el.style.setProperty("--list-h", `${Math.max(160, Math.floor(window.innerHeight - top - gap))}px`);
  // The container must reach the bottom of the window even when the main content is short; otherwise the column is
  // taller than the container it should stick inside and slides up out of view.
  if (split) {
    const docTop = split.getBoundingClientRect().top + window.scrollY;
    split.style.minHeight = `${Math.max(160, Math.floor(window.innerHeight - docTop - gap))}px`;
  }
}
// Cheap enough to run on every scroll event, and doing it directly keeps the height exact instead of a frame behind.
onMounted(() => {
  window.addEventListener("scroll", fitListColumn, { passive: true });
  window.addEventListener("resize", fitListColumn);
});
onBeforeUnmount(() => {
  window.removeEventListener("scroll", fitListColumn);
  window.removeEventListener("resize", fitListColumn);
});
// The column appears when the events tab opens: fit it at once (not a frame later), and again whenever the page resizes.
watch(
  listCol,
  (list, _old, onCleanup) => {
    if (!list) return;
    fitListColumn();
    const observer = new ResizeObserver(fitListColumn);
    observer.observe(document.body);
    onCleanup(() => observer.disconnect());
  },
  { flush: "post" },
);

/** Scroll the page only if the opened event's panel is not already in view (the list on the left stays put). */
function revealDetail() {
  const top = detailEl.value?.getBoundingClientRect().top;
  if (top !== undefined && (top < 0 || top > window.innerHeight * 0.6)) window.scrollBy({ top: top - 8, behavior: "auto" });
}

/** Open an event on the right (moving on with the keyboard, undo, or a click in the list). */
function showEvent(ev: EventRow) {
  panel.value = null;
  tagging.value = ev;
  tagNote.value = null;
  revealDetail();
}
/** A click in the list or the keyboard: another event replaces this one, so a draft is asked about first. */
async function selectEvent(ev: EventRow) {
  if (tagging.value && tagging.value.id !== ev.id && !(await confirmLeave())) return;
  showEvent(ev);
}
async function closeTagging() {
  if (await confirmLeave()) tagging.value = null;
}

/**
 * The tagging panel saved something. Reload first, then (for the first tag of an event) move on to the next
 * untagged one, using the FRESH list so the event just tagged is not offered again.
 */
async function onTagChanged(opts?: { advance?: boolean; goto?: string }) {
  await afterTag();
  if (opts?.goto) {
    const back = events.value.find((e) => e.id === opts.goto);
    if (back) showEvent(back);
    return;
  }
  if (!opts?.advance) return;
  const next = nextUntaggedInBatch(events.value, tagging.value?.id ?? null);
  if (next) showEvent(next);
  else {
    tagging.value = null;
    tagNote.value = currentBatch.value
      ? "這一批的事件都標記完了，可以在上方「標記完成」。"
      : events.value.some((e) => e.batchId)
        ? "這一批的事件都標記完了。"
        : "這個布設的事件都標記完了。";
  }
}

/** ← / → in the tagging panel: the previous event, or the next one that still needs tagging. */
async function onTagGo(direction: "next" | "prev") {
  const id = tagging.value?.id;
  if (!id) return;
  if (!(await confirmLeave())) return;
  if (direction === "prev") {
    const prev = neighbour(events.value, id, -1);
    if (prev) showEvent(prev);
    return;
  }
  const next = nextUntaggedInBatch(events.value, id);
  if (next) showEvent(next);
  else tagNote.value = "這一批沒有其他還沒標記的事件了。";
}

/** Batch: mark the picked events as empty shots (the server skips anything already tagged). */
async function markBlank(ids: string[]) {
  await run(async () => {
    const r = await api.markEventsBlank(deploymentId.value, ids);
    const parts = [`已把 ${r.marked} 個事件標為空拍`];
    if (r.skipped) parts.push(`${r.skipped} 個已經有標記，沒有動`);
    if (r.notFound) parts.push(`${r.notFound} 個找不到`);
    tagNote.value = parts.join("，") + "。";
    await Promise.all([loadDeployment(), loadSpecies()]);
  });
}

async function revert(id: string) {
  await run(async () => {
    await api.revertCorrection(id);
  });
  await afterChange();
}

async function logout() {
  await api.logout().catch(() => {});
  routeReady.value = false;
  void router.replace("/");
  view.value = "overview";
  me.value = null;
  clearData();
  sessionNote.value = null;
}

// ---- navigation: one "page" at a time. A view (files, events…) or a panel (upload, species…) fills the content area.
const VIEWS: PageKey[] = ["overview", "dashboard", "files", "events", "search", "stats", "map", "report"];
const PAGE_TITLE: Record<PageKey, string> = {
  overview: "所有專案",
  dashboard: "專案儀表板",
  files: "校時與檔案",
  events: "標記事件",
  upload: "匯入",
  inbox: "收件匣",
  trips: "回收管理",
  batches: "批次整理",
  search: "媒體",
  stats: "統計",
  map: "地圖",
  report: "製作報告",
  species: "物種清單",
  export: "匯出",
  manage: "相機與布設",
  members: "成員",
  projects: "專案管理",
  users: "使用者管理",
  account: "帳號",
  settings: "外觀",
};
/** Everything under 設定: the settings tab strip shows above these pages. */
const SETTINGS_PAGES: PageKey[] = ["settings", "account", "species", "manage", "members", "export", "projects", "users"];
/** Pages whose own numbers cover the project (or their own filters), not the working batch the sidebar has picked. */
const ANALYSIS_PAGES: PageKey[] = ["search", "stats", "map"];
/** Pages that show one deployment's data: the header names the deployment next to the project. */
const DEPLOYMENT_PAGES: PageKey[] = ["files", "events", "upload"];

const page = computed<PageKey>(() => (showAccount.value ? "account" : (panel.value ?? view.value)));
// only the file list and event pages read the per-deployment media / events
/** Where the media page opens when another page sent the reader there (the deployment's files page, 以事件顯示). */
const mediaScope = ref<{ deployment: string; batch: string; mode: "files" | "events"; status?: string } | null>(null);
// A remembered media position is only for the way back from tagging: any other page drops it.
watch(page, (now) => {
  if (now !== "events" && now !== "search") restore(`ctm.media.position.${activeProjectId.value}`);
});
watch(view, (_v, was) => {
  if (was === "search") mediaScope.value = null; // the next visit from the sidebar starts from what was remembered
});
function showAsEvents() {
  mediaScope.value = { deployment: deploymentId.value, batch: batchId.value === ALL_BATCHES ? "" : batchId.value, mode: "events", status: filter.value === "ALL" ? "" : filter.value };
  correcting.value = null;
  go("search");
}
async function openCorrection(depId: string, bId: string, flt?: string) {
  const msg = await openTarget(depId, bId, "files", flt);
  if (msg) showTargetError(msg);
}
const needsData = computed(() => page.value === "files" || page.value === "events");
watch(needsData, (on) => {
  if (on && !loadingCount.value) void ensureData();
  else if (!on) {
    deploymentLoad.invalidate();
    loadedKey = null;
  }
});
const inSettings = computed(() => SETTINGS_PAGES.includes(page.value));
const pageTitle = computed(() => PAGE_TITLE[page.value]);
const focusPanel = computed(() => panel.value !== null || showAccount.value);
/** The page the person came from, so 退出 goes back there. */
let tagReturn: PageKey = "dashboard";
watch(page, (now, before) => {
  if (now === "events" && before !== "events" && before !== "overview" && !SETTINGS_PAGES.includes(before)) tagReturn = before;
});
// A focused workspace exists only for a batch that is known: an address that names none (or a stale one) never lands in a
// page without the bar, it is resolved to a batch or sent back to a page that can be left (see resolveTaggingTarget).
const focusMode = computed(() => page.value === "events" && !!current.value && !!currentBatch.value && !inSettings.value);
watch(focusMode, (on) => {
  if (!on && document.fullscreenElement) void document.exitFullscreen();
});

// 設定 replaces the sidebar; "返回" goes back to the page that was open before it.
let pageBeforeSettings: PageKey = "overview";
watch(page, (now, before) => {
  if (SETTINGS_PAGES.includes(now) && !SETTINGS_PAGES.includes(before)) pageBeforeSettings = before;
});
function exitSettings() {
  go(pageBeforeSettings);
}

function go(key: PageKey) {
  showAccount.value = key === "account";
  if (key === "account") {
    panel.value = null;
    return;
  }
  if (VIEWS.includes(key)) {
    view.value = key as View;
    panel.value = null;
    if (key !== "files") correcting.value = null;
    return;
  }
  if (key === "members") membersProjectId.value = activeProjectId.value;
  panel.value = key as Exclude<Panel, null>;
  correcting.value = null;
}

const reportEditor = ref<InstanceType<typeof ReportView> | null>(null);
/** Run an action that leaves the page after asking once about anything unsaved (a tag draft, report text). */
async function leaveReport(action: () => void) {
  if (await confirmLeave()) {
    routeLoad.invalidate();
    targetLoad.invalidate();
    pickerOpen.value = false;
    routing.value = false;
    action();
  }
}

// ---- sidebar: full, or a narrow icon rail. The tagging page starts as a rail so the video gets the room.
const COLLAPSE_KEY = "ctm.sidebarCollapsed";
const narrowQuery = window.matchMedia("(max-width: 900px)");
const narrow = ref(narrowQuery.matches);
const onNarrow = (e: MediaQueryListEvent) => (narrow.value = e.matches);
onMounted(() => narrowQuery.addEventListener("change", onNarrow));
onBeforeUnmount(() => narrowQuery.removeEventListener("change", onNarrow));
const userCollapsed = ref(localStorage.getItem(COLLAPSE_KEY) === "true");
// The opened event covers the whole page on a narrow screen: lock the document behind it so it cannot scroll.
watchEffect(() => document.documentElement.classList.toggle("scroll-lock", narrow.value && !!tagging.value));
onBeforeUnmount(() => document.documentElement.classList.remove("scroll-lock"));
// Closing the tagging page or moving to another event starts it from the top again (the full-page panel scrolls by itself).
watch(
  () => tagging.value?.id ?? null,
  () => {
    if (detailEl.value) detailEl.value.scrollTop = 0;
  },
  { flush: "post" },
);

const eventsOverride = ref<boolean | null>(null); // expanded/collapsed by hand while on the tagging page
const drawerOpen = ref(false);
watch(page, () => (eventsOverride.value = null));

// ---- the phone drawer: while closed it takes no keyboard focus (inert), opening moves focus into it, Esc / the backdrop
// close it and focus goes back to the button that opened it, or to the new page's title when a page was picked.
let drawerOpener: HTMLElement | null = null;
let pageWhenOpened: PageKey = "overview";
function openDrawer() {
  drawerOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  pageWhenOpened = page.value;
  drawerOpen.value = true;
}
/** The page title of the screen now: the header's h1, or the panel's own heading where the header is hidden. */
function pageTitleEl(): HTMLElement | null {
  const h1 = document.querySelector<HTMLElement>(".page-head h1");
  if (h1 && h1.offsetParent !== null) return h1;
  return document.querySelector<HTMLElement>(".content main h1, .content main h2");
}
watch(drawerOpen, async (open) => {
  if (!narrow.value) return;
  await nextTick();
  if (open) {
    // the first control that is actually shown (the collapse toggle is hidden on a phone)
    const first = [...document.querySelectorAll<HTMLElement>("aside.sidebar button, aside.sidebar select")].find((el) => el.offsetParent !== null);
    first?.focus();
    return;
  }
  const title = page.value !== pageWhenOpened ? pageTitleEl() : null;
  if (title) {
    title.tabIndex = -1;
    title.focus();
  } else if (drawerOpener?.isConnected) drawerOpener.focus();
  else document.querySelector<HTMLElement>(".menu-btn")?.focus();
});
watch(narrow, (n) => {
  if (!n) drawerOpen.value = false; // back on the desktop: the sidebar is a normal column again
});
function onDrawerKey(e: KeyboardEvent) {
  if (e.key === "Escape" && drawerOpen.value && narrow.value) {
    if (document.querySelector("aside.sidebar ul.menu")) return; // the project list closes first
    e.preventDefault();
    drawerOpen.value = false;
  }
}
onMounted(() => document.addEventListener("keydown", onDrawerKey));
onBeforeUnmount(() => document.removeEventListener("keydown", onDrawerKey));
const autoRail = computed(() => page.value === "events");
// The settings menu is always shown in full: no icon rail there.
const sidebarCollapsed = computed(() => (narrow.value || inSettings.value ? false : (eventsOverride.value ?? (autoRail.value || userCollapsed.value))));
function toggleSidebar() {
  if (autoRail.value) eventsOverride.value = !sidebarCollapsed.value;
  else {
    userCollapsed.value = !userCollapsed.value;
    localStorage.setItem(COLLAPSE_KEY, String(userCollapsed.value));
  }
}
// Project-wide numbers from the batch list (no file or event rows needed): events still to tag, files whose time is suspect.
const navBadges = computed(() => {
  const mine = batches.value.filter((b) => projectDeployments.value.some((d) => d.id === b.deploymentId));
  return { events: mine.reduce((n, b) => n + b.untaggedEventCount, 0), files: mine.reduce((n, b) => n + (b.suspectCount ?? 0), 0) };
});

const membersProjectId = ref("");
const membersProject = computed(() => me.value?.projects.find((p) => p.id === membersProjectId.value) ?? null);
function openMembers(id: string) {
  if (panel.value === "members" && membersProjectId.value === id) {
    panel.value = null;
    return;
  }
  membersProjectId.value = id;
  panel.value = "members";
  correcting.value = null;
  tagging.value = null;
}

// A correction applies to the whole deployment, so its preview needs every file even while one batch is on screen.
const correctionMedia = ref<MediaRow[]>([]);
// The files page pins its banners + filters; the table below fits the rest of the window (see MediaTable), so it
// needs to know how tall the pinned block is.
let stickyObserver: ResizeObserver | null = null;
function bindFilesSticky(el: unknown) {
  stickyObserver?.disconnect();
  stickyObserver = null;
  if (!(el instanceof HTMLElement) || !el.parentElement) return;
  const host = el.parentElement;
  stickyObserver = new ResizeObserver(() => host.style.setProperty("--files-sticky-h", `${el.offsetHeight}px`));
  stickyObserver.observe(el);
}
onBeforeUnmount(() => stickyObserver?.disconnect());

// The app header stays at the top of the window; whatever else sticks sits below it, so it needs its height
// (--head-h, on the root because scroll padding and teleported content read it too). No header, no offset.
let headObserver: ResizeObserver | null = null;
function bindPageHead(el: unknown) {
  headObserver?.disconnect();
  headObserver = null;
  const root = document.documentElement.style;
  if (!(el instanceof HTMLElement)) return void root.removeProperty("--head-h");
  headObserver = new ResizeObserver(() => root.setProperty("--head-h", `${el.offsetHeight}px`));
  headObserver.observe(el);
}
onBeforeUnmount(() => bindPageHead(null));

const correctionAnchorEl = ref<HTMLElement | null>(null);
// The temperature / pressure popover (like the time correction one it opens next to its button).
const editingOverlay = ref<MediaRow | null>(null);
// The camera-name popover (a mismatch between the strip and the registered name), opened the same way.
const nameRow = ref<MediaRow | null>(null);
const nameAnchorEl = ref<HTMLElement | null>(null);
function startNameMismatch(row: MediaRow, button: HTMLElement) {
  if (nameRow.value?.id === row.id) {
    nameRow.value = null;
    return;
  }
  panel.value = null;
  correcting.value = null;
  editingOverlay.value = null;
  nameAnchorEl.value = button;
  nameRow.value = row;
}
async function nameFixed(name: string) {
  nameRow.value = null;
  toast(`已把相機名稱改成 ${name}`);
  await run(afterNameCorrected);
}
const overlayAnchorEl = ref<HTMLElement | null>(null);
function startOverlayEdit(row: MediaRow, button: HTMLElement) {
  if (editingOverlay.value?.id === row.id) {
    editingOverlay.value = null; // the same button again closes the popover
    return;
  }
  panel.value = null;
  correcting.value = null;
  nameRow.value = null;
  overlayAnchorEl.value = button;
  editingOverlay.value = row;
}
async function overlayValuesSaved() {
  editingOverlay.value = null;
  toast("已修正這個檔案的溫度與氣壓");
  await run(loadDeployment);
}
// What it was opened for is gone when the page, deployment, batch or a panel changes.
watch([view, deploymentId, batchId, panel], () => {
  editingOverlay.value = null;
  nameRow.value = null;
});
async function startCorrection(row: MediaRow, button: HTMLElement) {
  const depAtClick = deploymentId.value;
  editingOverlay.value = null;
  nameRow.value = null;
  if (correcting.value?.id === row.id) {
    correcting.value = null; // the same button again closes the popover
    return;
  }
  panel.value = null;
  correctionAnchorEl.value = button;
  if (batchId.value) {
    await run(async () => {
      const all = (await api.media(depAtClick)).media;
      if (deploymentId.value === depAtClick) correctionMedia.value = all;
    });
    if (deploymentId.value !== depAtClick) return;
  } else correctionMedia.value = media.value;
  correcting.value = row;
}

/** A project card on the home page: open it on its dashboard, or straight into tagging when it has somewhere to tag. */
async function openFromOverview(id: string, target: "dashboard" | "events") {
  switchProject(id);
  go("dashboard");
  if (target !== "events") return;
  await nextTick();
  await loadSettled(); // the project's deployment must be loaded before the picker can name its batches
  await startTagging();
}

/** From the project dashboard: a page, optionally on one deployment, batch and filter (a to-do keeps its scope). */
async function goFromDashboard(key: PageKey, depId?: string, bId?: string, flt?: string) {
  if (key === "trips") tripsSection.value = flt === "import" ? "import" : "plan";
  if (key === "events" && bId === undefined) return void startTagging(); // no batch named: ask which one
  if (key === "events" && bId) {
    const why = await openTarget(depId ?? deploymentId.value, bId, "events");
    if (why) return showTargetError(why);
    return void (await goFirstUntagged());
  }
  if (!depId) return go(key);
  if (bId === undefined) {
    if (depId !== deploymentId.value) deploymentId.value = depId;
    return go(key);
  }
  const why = await openTarget(depId, bId, key, flt);
  if (why) showTargetError(why);
}

/** Resolves when no deployment load is running (the deployment watcher has started its load by the time this is called). */
function loadSettled(): Promise<void> {
  // already idle: answer at once (an immediate watcher would call stop() before it is assigned)
  if (loadingCount.value === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = watch(loadingCount, (n) => {
      if (n === 0) {
        stop();
        resolve();
      }
    });
  });
}

/** Why the inbox link could not open its batch; shown on the inbox page, which stays open. */
const reviewError = ref<string | null>(null);

// Sent to 相機與布設 to fill in a missing coordinate: which deployment, and the page to come back to.
const coordFix = ref<{ deploymentId: string; from: "map" | "export" } | null>(null);
const FIX_BACK: Record<"map" | "export", string> = { map: "地圖", export: "匯出" };
function startCoordinateFix(deploymentId: string, from: "map" | "export") {
  coordFix.value = { deploymentId, from };
  go("manage");
}
function endCoordinateFix() {
  const back = coordFix.value?.from;
  coordFix.value = null;
  if (back) go(back);
}

/**
 * Open one batch ("" = all batches of the deployment) of a deployment on a page, with an optional files filter.
 * The batch is checked against a fresh batch list (ids, never names), and the filter is applied only once that batch's
 * data is in. Returns why it could not, or null. A stale target never falls back to some other batch.
 */
async function openTarget(depId: string, bId: string, key: PageKey, flt?: string): Promise<string | null> {
  const ticket = targetLoad.begin();
  const pid = activeProjectId.value;
  const before = page.value;
  const beforeDep = deploymentId.value;
  const beforeBatch = batchId.value;
  const stale = () => !targetLoad.isCurrent(ticket) || activeProjectId.value !== pid || page.value !== before || deploymentId.value !== beforeDep || batchId.value !== beforeBatch;
  let fresh: ProjectBatch[];
  try {
    fresh = (await api.batches(pid)).batches;
  } catch (e) {
    if (stale()) return TARGET_CANCELLED;
    return `無法確認這個批次：${(e as Error).message}`;
  }
  if (stale()) return TARGET_CANCELLED;
  const depIds = projectDeployments.value.map((d) => d.id);
  const target = bId
    ? resolveReviewTarget(fresh, depIds, depId, bId)
    : depIds.includes(depId)
      ? ({ ok: true, deploymentId: depId, batchId: "" } as const)
      : ({ ok: false, reason: "找不到這個布設，它可能已被刪除，或不在目前專案裡。" } as const);
  if (!target.ok) return target.reason;
  let prepared: { m: Awaited<ReturnType<typeof api.media>>; c: Awaited<ReturnType<typeof api.corrections>>; e: Awaited<ReturnType<typeof api.events>> } | null = null;
  if (key === "files" || key === "events") {
    try {
      const [m, c, e] = await Promise.all([api.media(target.deploymentId, target.batchId), api.corrections(target.deploymentId), api.events(target.deploymentId, target.batchId)]);
      prepared = { m, c, e };
    } catch (e) {
      return stale() ? TARGET_CANCELLED : `無法載入目標批次：${(e as Error).message}`;
    }
  }
  if (stale()) return TARGET_CANCELLED;
  deploymentLoad.invalidate();
  pendingBatch = wantBatch = null;
  pickDefaultBatch = false;
  batches.value = fresh;
  if (target.deploymentId !== deploymentId.value) {
    preparedDeployment = target.deploymentId;
    deploymentId.value = target.deploymentId;
  }
  batchId.value = target.batchId;
  tagNote.value = null;
  tagging.value = null;
  correcting.value = null;
  filter.value = "ALL";
  media.value = prepared?.m.media ?? [];
  events.value = prepared?.e.events ?? [];
  corrections.value = prepared?.c ?? [];
  loadedKey = prepared ? scopeKey() : null;
  if (prepared) tz.value = prepared.m.timezone;
  go(key);
  if (flt && FILTERS.some((f) => f.key === flt)) filter.value = flt as Filter;
  return null;
}

/** From the inbox: a finished batch has suspect times. Show exactly that batch on the files page, 可疑 filter on. */
async function openReview(depId: string, bId: string) {
  reviewError.value = null;
  const error = await openTarget(depId, bId, "files", "SUSPECT");
  if (error !== TARGET_CANCELLED) reviewError.value = error;
}

// ---- the address bar: every page has its own URL (see lib/routes.ts). The state above stays the source of truth while
// the person clicks around: it is written to the address (a new history entry per page, a replaced one for batch /
// event / filter changes). The other way round — a reload, a link, back / forward — applyRoute() puts the state in place.
const router = useRouter();
const route = useRoute();
// Sidebar actions change page state before the address changes. Browser history does the reverse.
// Addresses the app writes itself (state first, then the address) are not asked about: the question was asked when the
// state changed. Everything else (back, forward, a pasted link) is asked once when something unsaved would be lost.
let ownNavigation = false;
const stopLeaveGuard = router.beforeEach(async (to) => {
  if (ownNavigation) return;
  const dirty = dirtyDrafts();
  if (!dirty.length) return;
  const target = parsePath(to.fullPath);
  // staying on the same project's report keeps the report text
  if (dirty.every((d) => d.what === "報告文字") && target.page === "report" && target.projectId === activeProjectId.value) return;
  return (await confirmLeave()) ? undefined : false;
});
onBeforeUnmount(stopLeaveGuard);
const routeReady = ref(false);
const routing = ref(false); // an address is being applied: the state is not written back yet
let pendingBatch: string | null = null; // batch asked for by the address ("" = all), used by the next deployment load
let pendingEventId: string | null = null; // event asked for by the address, opened once the events are loaded

const routeState = computed<RouteState>(() => ({
  page: page.value,
  projectId: activeProjectId.value,
  deploymentId: deploymentId.value,
  batchId: batchId.value,
  eventId: tagging.value?.id ?? null,
  filter: filter.value,
}));
const pathNow = computed(() => router.resolve(buildPath(routeState.value)).fullPath);

watch(
  // not while an address is applied or a deployment is loading: the state is half way there
  () => (routeReady.value && me.value && !routing.value && !loadingCount.value ? pathNow.value : null),
  (path) => {
    if (!path || path === route.fullPath) return;
    const samePage = path.split("?")[0] === route.path;
    ownNavigation = true;
    void (samePage ? router.replace(path) : router.push(path)).finally(() => (ownNavigation = false));
  },
  { flush: "post" },
);

watch(
  () => route.fullPath,
  (full) => {
    if (!routeReady.value || !me.value || full === pathNow.value) return; // our own write
    void applyRoute(parsePath(full));
  },
);

/** Open an event named by the address, once its list is there. */
function showPendingEvent() {
  // the load that finishes first may land before the address has moved the page to events: keep the id for the next try
  if (!pendingEventId || loadingCount.value || page.value !== "events" || loadedKey !== scopeKey()) return;
  const ev = events.value.find((e) => e.id === pendingEventId);
  pendingEventId = null;
  if (ev && page.value === "events") showEvent(ev);
}

async function applyRoute(r: RouteState) {
  if (!me.value) return;
  pickerOpen.value = false;
  const ticket = routeLoad.begin();
  routing.value = true;
  try {
    const projectOk = r.projectId && me.value.projects.some((p) => p.id === r.projectId);
    if (r.projectId && !projectOk) {
      go("overview");
      toast("找不到這個專案或沒有存取權限。", "error");
      return;
    }
    if (projectOk && r.projectId !== activeProjectId.value) {
      tagging.value = null;
      correcting.value = null;
      deploymentLoad.invalidate();
      targetLoad.invalidate();
      loadedKey = null;
      activeProjectId.value = r.projectId;
      deploymentId.value = deploymentFor(r.projectId);
      await nextTick();
    }
    const target = r.deploymentId ? deployments.value.find((d) => d.id === r.deploymentId) : undefined;
    if (r.deploymentId && (!target || target.projectId !== activeProjectId.value)) {
      go("dashboard");
      toast("找不到網址指定的佈設，請重新選擇。", "error");
      return;
    }
    pendingEventId = r.page === "events" ? r.eventId : null;
    // A load the boot (or the previous page) started would otherwise land after this and put its default batch back.
    if (loadingCount.value) await loadSettled();
    if (!routeLoad.isCurrent(ticket)) return;
    if (target && target.projectId === activeProjectId.value) {
      pendingBatch = r.batchId;
      if (target.id !== deploymentId.value) deploymentId.value = target.id; // its watcher loads it, on pendingBatch
      else if (r.batchId !== null && r.batchId !== batchId.value) await run(loadDeployment);
      else pendingBatch = null; // nothing to reload
    }
    await nextTick(); // the deployment watcher has reset its page state by now
    if (!routeLoad.isCurrent(ticket)) return;
    go(r.page);
    if (r.page === "events" && !r.eventId) tagging.value = null; // back to the list: no event open
    if (r.filter && FILTERS.some((f) => f.key === r.filter)) filter.value = r.filter as Filter;
    if (r.page === "events") await resolveTaggingTarget(r, ticket);
    showPendingEvent();
  } finally {
    if (routeLoad.isCurrent(ticket)) routing.value = false;
  }
}

/**
 * The tagging page needs one batch. The address may name an event, a batch, both, or neither (an old bookmark with no or
 * "all" batches). Order: the named event (and the batch it belongs to), then the named batch, else ask which batch with
 * the picker, leaving a page that can be left behind it. A named event that is not in the named batch says so.
 */
async function resolveTaggingTarget(r: RouteState, ticket: number) {
  if (r.eventId) {
    try {
      const target = await api.eventTarget(r.eventId);
      if (!routeLoad.isCurrent(ticket)) return;
      if (target.projectId !== activeProjectId.value || (r.deploymentId && r.deploymentId !== target.deploymentId) || (r.batchId && r.batchId !== target.batchId) || !target.batchId) throw new Error("事件不屬於指定範圍");
      const why = await openTarget(target.deploymentId, target.batchId, "events");
      if (!routeLoad.isCurrent(ticket) || why === TARGET_CANCELLED) return;
      if (why) throw new Error(why);
      const found = events.value.find((e) => e.id === r.eventId);
      if (!found) throw new Error("事件已重新分組");
      pendingEventId = null;
      showEvent(found);
      return;
    } catch (e) {
      if (!routeLoad.isCurrent(ticket)) return;
      toast((e as Error).message, "error");
      pendingEventId = null;
      go("dashboard");
      await startTagging();
      return;
    }
  }
  await ensureData();
  if (!routeLoad.isCurrent(ticket)) return;
  if (!current.value) return;
  if (r.batchId && batchId.value === r.batchId) {
    await goFirstUntagged();
    return;
  }
  pendingEventId = null;
  go(tagReturn === "events" ? "dashboard" : tagReturn);
  await startTagging();
}

/** From a map popup: jump to that deployment's files. */
function openDeployment(id: string) {
  deploymentId.value = id;
  view.value = "files";
  panel.value = null;
}
</script>

<template lang="pug">
  p.muted.boot(v-if="booting") 載入中…
  template(v-else-if="!me")
    p.session-note(v-if="sessionNote" role="status") {{ sessionNote }}
    LoginView(@logged-in="enter")
  .app(v-else :class="{ 'events-open': page === 'events', 'focus-mode': focusMode }")
    Sidebar(
      v-if="!focusMode"
      @start-tagging="startTagging"
      :me="me"
      :active-project="activeProject"
      :page="page === 'batches' ? 'trips' : page === 'files' ? 'search' : page"
      :collapsed="sidebarCollapsed"
      :open="drawerOpen"
      :inert="narrow && !drawerOpen"
      :has-deployment="!!current"
      :can-inbox="canInbox"
      :can-upload="canUpload"
      :is-admin="isAdmin"
      :can-report="canEdit"
      :badges="navBadges"
      @go="key => key === page ? go(key) : leaveReport(() => go(key))"
      @switch-project="id => id !== activeProjectId && leaveReport(() => switchProject(id))"
      @toggle="toggleSidebar"
      @close="drawerOpen = false"
      @logout="leaveReport(logout)"
      @exit-settings="exitSettings"
    )
    .content(:inert="narrow && drawerOpen")
      //- 製作報告 draws its own big header (this one's content included), so it is skipped there
      TaggingBar(
        v-if="focusMode && currentBatch"
        :camera="currentBatch.cameraName"
        :batch="batchTitle(currentBatch)"
        :total="events.length"
        :pending="untaggedEvents"
        :list-open="listOpen"
        :fullscreen="isFullscreen"
        :can-complete="canEdit && currentBatch.curation === 'IN_PROGRESS'"
        :locked="taggingLocked || currentLocked"
        @exit="exitTagging"
        @switch-batch="switchBatchFromBar"
        @toggle-list="listOpen = !listOpen"
        @toggle-fullscreen="toggleFullscreen"
        @complete="actOnBatch('complete')"
      )
      header.page-head(v-if="!(page === 'report' && current) && !focusMode" :ref="bindPageHead" :class="{ 'settings-head': inSettings }")
        button.menu-btn(type="button" aria-label="開啟選單" :aria-expanded="drawerOpen" @click="openDrawer") ☰
        nav.crumbs(aria-label="目前位置")
          template(v-if="page !== 'overview'")
            span.crumb-project(:title="'目前專案'") {{ activeProject?.name ?? "尚無專案" }}
            template(v-if="DEPLOYMENT_PAGES.includes(page) && deploymentLabel")
              span.sep(aria-hidden="true") ›
              span {{ deploymentLabel }}
            span.sep(aria-hidden="true") ›
          //- the batch badge and the page name show together: which batch, and which page
          template(v-if="currentBatch && DEPLOYMENT_PAGES.includes(page) && page !== 'upload'")
            span.batch-chip(:title="`${currentBatch.cameraName} 的這一張 SD 卡`") 批次 {{ batchTitle(currentBatch) }}
            span.sep(aria-hidden="true") ›
          h1 {{ pageTitle }}
        span.role(v-if="activeProject") {{ ROLE_LABEL[activeProject.role] }}
      ScopeBar(
        v-if="current && (page === 'files' || page === 'upload')"
        :deployments="projectDeployments"
        :deployment-id="deploymentId"
        :batches="deploymentBatches"
        :batch-id="batchId"
        :deployment-only="page === 'upload'"
        @select-deployment="deploymentId = $event"
        @select-batch="selectBatch"
      )
      main
        AppearancePanel(v-if="panel === 'settings'")
        AccountPanel(v-if="showAccount" :me="me")
        UsersPanel(
          v-if="panel === 'users' && me.user.isSuperuser"
          :current-user-id="me.user.id"
        )
        ProjectsPanel(
          v-if="panel === 'projects'"
          :projects="me.projects"
          @changed="afterProjects"
          @members="openMembers"
        )
        //- Outside the deployment-dependent block too: a brand-new project has no deployment yet.
        MembersPanel(
          v-if="panel === 'members' && membersProject"
          :key="membersProject.id"
          :project-id="membersProject.id"
          :project-name="membersProject.name"
          :current-user-id="me.user.id"
        )
        //- Outside the deployment-dependent block: a project with no deployments yet must still reach it.
        ManagePanel(
          v-if="panel === 'manage'"
          :projects="me.projects"
          :initial-project-id="focusProjectId || activeProjectId"
          :deployments="deployments"
          :selected-deployment-id="deploymentId"
          :start-tab="deployments.length ? 'deployments' : 'cameras'"
          :fix-id="coordFix?.deploymentId"
          :back-label="coordFix ? FIX_BACK[coordFix.from] : undefined"
          @back="endCoordinateFix"
          @changed="afterManage"
        )
        //- Project-level pages: need the project, not a deployment.
        SpeciesPanel(
          v-if="panel === 'species' && activeProject"
          :project-id="activeProject.id"
          :project-name="activeProject.name"
          :species="species"
          :can-edit="canEdit"
          @changed="afterTag"
        )
        EventSheetPanel(
          v-if="panel === 'export' && activeProject"
          :key="'sheet-' + activeProject.id"
          :project-id="activeProject.id"
          :project-name="activeProject.name"
          :deployments="projectDeployments"
          :batches="batches"
        )
        ExportPanel(
          v-if="panel === 'export' && activeProject"
          :key="activeProject.id"
          :project-id="activeProject.id"
          :project-name="activeProject.name"
          :deployments="projectDeployments"
          :default-contributor="me.user.name ?? ''"
          :can-edit="canEdit"
          @fix-coordinates="startCoordinateFix($event, 'export')"
        )
        InboxPanel(
          v-if="panel === 'inbox' && canInbox && activeProject"
          :key="activeProject.id"
          :project-id="activeProject.id"
          :project-name="activeProject.name"
          :deployments="projectDeployments"
          @close="panel = null"
          :review-error="reviewError"
          @changed="afterChange"
          @review="openReview"
          @dismiss-review-error="reviewError = null"
        )
        TripsPanel(
          v-if="(panel === 'trips' || panel === 'batches') && activeProject"
          :key="activeProject.id"
          :project-id="activeProject.id"
          :project-name="activeProject.name"
          :can-manage="isAdmin"
          :tab="tripsTab"
          :can-upload="canUpload"
          :can-inbox="canInbox"
          :batches="batches"
          :can-edit="canEdit"
          @close="panel = null"
          @tab="onTripsTab"
          @upload="startVisitImport"
          @inbox="go('inbox')"
          @batches-changed="run(loadDeployment)"
          @open-batch="openBatch"
        )
        UploadPanel(
          v-if="panel === 'upload' && canUpload && current"
          :key="`${current.id}:${uploadRound}`"
          :deployment-id="current.id"
          :deployment-label="deploymentLabel"
          :visit="uploadVisit"
          @close="panel = null"
          @changed="afterChange"
          @new-card="onUploadNewCard"
        )
        p.err(v-if="error" role="alert")
          | 無法載入：{{ error }}（請確認 API 已啟動：
          code pnpm dev:api
          | ）
        template(v-if="!focusPanel")
          OverviewView(
            v-if="view === 'overview'"
            :active-project-id="activeProjectId"
            @open="openFromOverview"
            @create="go('projects')"
            @settings="switchProject($event); go('projects')"
          )
          ProjectDashboard(
            v-else-if="view === 'dashboard' && activeProject"
            :key="activeProject.id"
            :project-id="activeProject.id"
            :project-name="activeProject.name"
            :can-upload="canUpload"
            @go="goFromDashboard"
          )
          template(v-else)
            p.muted(v-if="loading") 載入中…
            .empty(v-else-if="!projectDeployments.length && !error")
              template(v-if="activeProject")
                p 「{{ activeProject.name }}」還沒有布設。
                p.muted
                  | 先到「相機與布設」新增相機，再建立布設，之後就能匯入影片。 
                  button.link(@click="go('manage')") 開啟相機與布設
              template(v-else)
                p 目前沒有專案。
                p.muted
                  | 你還不屬於任何專案。可以自己建立一個，或請專案管理員把你加入。 
                  button.link(@click="go('projects')") 建立專案
            template(v-else-if="current")
              //- on the events tab the batch card already shows files, timezone and progress: only warnings are left here
              section.summary(
                v-if="page !== 'report' && !ANALYSIS_PAGES.includes(page) && (page !== 'events' || counts.SUSPECT || counts.CORRECTED || processingCount || failedCount)"
                aria-label="摘要"
              )
                template(v-if="page !== 'events'")
                  span.muted(v-if="!currentBatch && deploymentBatches.length > 1") 全部批次
                  span.muted 時區 {{ tz }}
                  span 共 {{ counts.ALL }} 個檔案
                  span {{ events.length }} 個事件
                  span.s-suspect(v-if="untaggedEvents") {{ untaggedEvents }} 個未標記
                span.s-suspect(v-if="counts.SUSPECT") {{ counts.SUSPECT }} 個時間可疑
                span.s-corrected(v-if="counts.CORRECTED") {{ counts.CORRECTED }} 個已校正
                span.muted(v-if="processingCount") {{ processingCount }} 個縮圖/瀏覽版處理中…
                span.s-suspect(v-if="failedCount") {{ failedCount }} 個轉檔失敗
              SearchView(
                v-if="view === 'search'"
                ref="searchViewRef"
                :key="current.projectId"
                :project-id="current.projectId"
                :deployments="projectDeployments"
                :batches="batches"
                :species="species"
                :can-tag="canEdit"
                :scope="mediaScope"
                @play="playing = $event"
                @tag-event="tagEventFromCard"
                @open-files="openCorrection"
              )
              StatsView(
                v-else-if="view === 'stats'"
                :key="current.projectId"
                :project-id="current.projectId"
                :deployments="projectDeployments"
              )
              ReportView(
                v-else-if="view === 'report'"
                ref="reportEditor"
                :key="current.projectId"
                :project-id="current.projectId"
                :project-name="activeProject?.name ?? ''"
                :role-label="activeProject ? (ROLE_LABEL[activeProject.role] ?? '') : ''"
                :is-admin="isAdmin"
                @menu="openDrawer"
              )
              MapView(
                v-else-if="view === 'map'"
                :key="current.projectId"
                :project-id="current.projectId"
                :can-edit="canEdit"
                @fix-coordinates="startCoordinateFix($event, 'map')"
                @open="openDeployment"
              )
              template(v-else-if="view === 'files'")
                NameMismatchPanel(
                  v-if="nameRow && current?.cameraOverlayName"
                  :key="nameRow.id"
                  :row="nameRow"
                  :deployment-id="deploymentId"
                  :registered-name="current.cameraOverlayName"
                  :can-fix="canEdit && !currentLocked"
                  :anchor-el="nameAnchorEl"
                  @close="nameRow = null"
                  @saved="nameFixed"
                )
                OverlayValuesPanel(
                  v-if="editingOverlay && canEdit"
                  :key="editingOverlay.id"
                  :row="editingOverlay"
                  :anchor-el="overlayAnchorEl"
                  @close="editingOverlay = null"
                  @saved="overlayValuesSaved"
                )
                CorrectionPanel(
                  v-if="correcting && canEdit"
                  :key="correcting.id"
                  :anchor="correcting"
                  :anchor-el="correctionAnchorEl"
                  :all-media="correctionMedia"
                  :corrections="corrections"
                  :batches="deploymentBatches"
                  :tz="tz"
                  :deployment-id="deploymentId"
                  @close="correcting = null"
                  @applied="afterChange"
                )
                .files-sticky(:ref="bindFilesSticky")
                  .media-switch
                    SegmentedChoice(:model-value="'files'" label="顯示方式" name="files-mode" :options="[{ value: 'files', label: '檔案列表' }, { value: 'events', label: '以事件顯示' }]" @update:model-value="showAsEvents")
                  p.banner(v-if="currentLocked" role="status") 此批次已歸檔，時間校正已鎖定。需要修改的話，先到「批次整理」或「標記事件」把它解鎖。
                  p.banner(v-if="counts.SUSPECT" role="status")
                    template(v-if="canEdit") 有 {{ counts.SUSPECT }} 個檔案的時間看起來不對。點「可疑」篩選後，對該列按「校正時間」。
                    template(v-else) 有 {{ counts.SUSPECT }} 個檔案的時間看起來不對。你是「{{ ROLE_LABEL[role!] }}」，請通知有編輯權限的成員校正。
                  p.banner(v-if="nameMismatchCount" role="status")
                    | 有 {{ nameMismatchCount }} 個檔案畫面上的相機名稱和「{{ current.cameraName }}」登錄的（{{ current.cameraOverlayName }}）不一樣， 可能是 SD 卡放錯布設，請確認。 
                    button.link(@click="filter = 'NAME_MISMATCH'") 只看這些檔案
                    button.link(v-if="canEdit && !currentLocked && current.cameraOverlayName" @click="correctNameMismatch(nameMismatchRows)") 全部改成 {{ current.cameraOverlayName }}
                  nav.filters(aria-label="篩選")
                    button(
                      v-for="f in FILTERS.filter((x) => x.key !== 'NAME_MISMATCH' || counts.NAME_MISMATCH > 0 || filter === x.key)"
                      :key="f.key"
                      :class="{ on: filter === f.key }"
                      :aria-pressed="filter === f.key"
                      @click="filter = f.key"
                    )
                      | {{ f.label }} 
                      span.n {{ counts[f.key] }}
                    button.link(v-if="narrow" type="button" :aria-pressed="fullTable" @click="fullTable = !fullTable") {{ fullTable ? "改回精簡檢視" : "顯示完整表格" }}
                    label.rating-filter
                      | 星等
                      UiSelect(v-model="ratingFilter" label="星等" :options="ratingOptions")
                MediaTable(
                  :observations-by-media="observationsByMedia"
                  :highlight-id="highlightId"
                  :playing="!!playing"
                  :rows="rows"
                  :batch-names="batchNames"
                  :locked-batch-ids="lockedIds"
                  :tz="tz"
                  :can-edit="canEdit && !currentLocked"
                  :active-anchor-id="correcting?.id ?? null"
                  :active-overlay-id="editingOverlay?.id ?? null"
                  :active-name-id="nameRow?.id ?? null"
                  :registered-name="current.cameraOverlayName ?? null"
                  @name-mismatch="startNameMismatch"
                  @play="playing = $event"
                  :compact="narrow && !fullTable"
                  :empty-message="emptyFiles?.message"
                  :empty-action-label="emptyFiles?.action"
                  @empty-action="clearFileFilters"
                  @correct="startCorrection"
                  @edit-overlay="startOverlayEdit"
                )
                CorrectionList(:rows="corrections" :can-edit="canEdit && !currentLocked" @revert="revert")
              .split(v-else ref="splitEl" :class="{ 'list-hidden': !listOpen }")
                aside.list-col(v-show="listOpen" ref="listCol" aria-label="事件清單")
                  EventsView(
                    :events="events"
                    :tz="tz"
                    :can-edit="canEdit"
                    :active-event-id="tagging?.id ?? null"
                    :batch="currentBatch"
                    :batches="deploymentBatches"
                    :locked-batch-ids="lockedIds"
                    :batch-busy="batchBusy"
                    @select="selectEvent"
                    @blank="markBlank"
                    @batch-action="actOnBatch"
                  )
                section.detail-col(ref="detailEl" :class="{ open: !!tagging }")
                  p.ok(v-if="tagNote" role="status") {{ tagNote }}
                  TagPanel(
                    v-if="tagging"
                    ref="tagPanelRef"
                    :event="tagging"
                    :species="species"
                    :project-id="current.projectId"
                    :tz="tz"
                    :readonly="!canEdit || taggingLocked"
                    :locked="taggingLocked"
                    :next-event="nextUntaggedInBatch(events, tagging.id)"
                    @close="closeTagging"
                    @changed="onTagChanged"
                    @go="onTagGo"
                  )
                  .placeholder.muted(v-else)
                    p
                      template(v-if="events.length") 點左邊的事件，就會在這裡播放影片{{ canEdit ? "並開始標記" : "" }}。
                      template(v-else) 這個布設還沒有事件。先匯入影片。
    VideoDialog(
      v-if="playing"
      :media="playing"
      :list="playingList"
      @select="playing = $event"
      :event="playingEvent"
      :species="species"
      :readonly="playingReadonly"
      @changed="refreshQuiet"
      @close="playing = null"
    )
    BatchPicker(
      v-model:show="pickerOpen"
      :batches="batches"
      :loading="pickerLoading"
      :error="pickerError"
      :can-unlock="canEdit"
      :can-upload="canUpload"
      @select="pickBatch"
      @unlock="unlockFromPicker"
      @retry="refreshPicker"
      @go-upload="go('upload')"
    )
    ConfirmDialog
    ToastHost
</template>

<style scoped>
.boot {
  padding: 40px;
  text-align: center;
}
.session-note {
  max-width: 380px;
  margin: 24px auto -12px;
  padding: 10px 14px;
  background: var(--suspect-bg);
  color: var(--suspect);
  border-radius: 8px;
  text-align: center;
}
.app {
  display: flex;
  align-items: flex-start;
  min-height: 100vh;
}
.content {
  flex: 1;
  min-width: 0;
  padding: 0 24px 48px;
}
.content > main {
  max-width: 1440px;
}
/* Settings has its own left-hand menu (which names the project): its page header is just the page title, with the ☰ button on narrow screens. */
.settings-head > .role,
.settings-head .crumbs > :not(h1) {
  display: none;
}
.page-head {
  position: sticky;
  top: 0;
  z-index: calc(var(--z-sticky) + 1); /* over the pinned bars that stick right below it */
  display: flex;
  align-items: center;
  gap: 12px;
  /* out to the edges of the content area, so nothing shows beside it while the page scrolls under */
  margin: 0 -24px 6px;
  padding: 10px 24px;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}
.crumbs {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--muted);
}
.crumbs .sep {
  opacity: 0.6;
}
.crumb-project {
  color: var(--accent);
  font-weight: 700;
}
h1 {
  font-size: 1.25rem;
  margin: 0;
  color: var(--text);
}
.menu-btn {
  display: none;
}
@media (max-width: 900px) {
  .menu-btn {
    display: inline-block;
  }
  .content {
    padding: 0 14px 48px;
  }
  .page-head {
    margin-inline: -14px;
    padding-inline: 14px;
  }
}
.role {
  margin-left: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.9rem;
  font-weight: 600;
}
.summary {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.batch-chip {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--ok-bg);
  color: var(--accent);
  font-weight: 600;
}
.s-suspect {
  color: var(--suspect);
  font-weight: 600;
}
.s-corrected {
  color: var(--corrected);
  font-weight: 600;
}
.media-switch {
  max-width: 360px;
  margin-bottom: 8px;
}
.files-sticky {
  position: sticky;
  top: calc(var(--head-h, 0px) - 1px); /* 1px under the header: no sliver of content between them */
  z-index: var(--z-sticky);
  background: var(--bg);
  padding: 8px 0 12px;
}
.files-sticky .filters {
  margin-bottom: 0;
}
.banner {
  background: var(--suspect-bg);
  color: var(--suspect);
  padding: 10px 14px;
  border-radius: 8px;
  margin: 0 0 12px;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.rating-filter {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 1rem;
  white-space: nowrap;
}
.rating-filter .ui-select {
  width: 140px;
  min-width: 0;
}
.filters button.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.n {
  opacity: 0.75;
  margin-left: 4px;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--ok);
}
.split.list-hidden {
  grid-template-columns: minmax(0, 1fr);
}
.split {
  display: grid;
  grid-template-columns: minmax(230px, 290px) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  /* min-height is set by fitListColumn(): just tall enough for the list to reach the bottom of the window */
}
/* The page's usual bottom padding would stop the list short of the window edge at the end of the page. */
.app.events-open .content {
  padding-bottom: 8px;
}
.list-col {
  position: sticky;
  top: calc(var(--head-h, 0px) + 8px);
  /* as tall as the visible content area: fitListColumn() sets --list-h from where the column is now to the bottom of the window */
  height: var(--list-h, calc(100vh - 16px - var(--head-h, 0px)));
  overflow-y: auto; /* the list scrolls by itself, so the open event stays in view */
  scrollbar-gutter: stable; /* its scrollbar appearing (fewer / more events) must not shift the cards */
  /* the scroll container clips anything outside it: leave room for the 2px active/picked ring on the left and top */
  padding: 0 4px 0 3px;
}
.detail-col {
  min-width: 0;
}
.placeholder {
  display: grid;
  place-items: center;
  min-height: 320px;
  height: 100%;
  text-align: center;
}
/* Middle widths (a laptop, the sidebar a narrow rail): a slimmer event column keeps the player and the tag form side by
   side (the panel switches to one column below 760px of its own width). Wide windows keep the full-width column. */
@media (min-width: 901px) and (max-width: 1279px) {
  .split {
    grid-template-columns: minmax(196px, 220px) minmax(0, 1fr);
    gap: 16px;
  }
}
@media (max-width: 900px) {
  .split {
    grid-template-columns: 1fr;
  }
  /* Narrow screens: the whole list flows with the page (no inner scroll box, no upper/lower split); the opened
     event covers the full page and its 關閉 button comes back to the list. */
  .list-col {
    position: static;
    height: auto;
    overflow: visible;
    padding: 0;
  }
  .detail-col:not(.open) {
    display: none;
  }
  .detail-col.open {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    background: var(--bg);
    padding: 12px 14px 32px;
  }
}
.empty {
  text-align: center;
  padding: 48px 0;
}
code {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
}
</style>
