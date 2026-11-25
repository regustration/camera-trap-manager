<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  ApiError,
  api,
  setUnauthorizedHandler,
  type CorrectionRow,
  type DeploymentSummary,
  type EventRow,
  type MeResponse,
  type MediaRow,
  type PlayableMedia,
  type Species,
} from "./api";
import AccountPanel from "./components/AccountPanel.vue";
import CorrectionList from "./components/CorrectionList.vue";
import CorrectionPanel from "./components/CorrectionPanel.vue";
import EventsView from "./components/EventsView.vue";
import ExportPanel from "./components/ExportPanel.vue";
import LoginView from "./components/LoginView.vue";
import ManagePanel from "./components/ManagePanel.vue";
import MediaTable from "./components/MediaTable.vue";
import MembersPanel from "./components/MembersPanel.vue";
import MapView from "./components/MapView.vue";
import SearchView from "./components/SearchView.vue";
import StatsView from "./components/StatsView.vue";
import ProjectsPanel from "./components/ProjectsPanel.vue";
import SpeciesPanel from "./components/SpeciesPanel.vue";
import TagPanel from "./components/TagPanel.vue";
import UploadPanel from "./components/UploadPanel.vue";
import UsersPanel from "./components/UsersPanel.vue";
import VideoDialog from "./components/VideoDialog.vue";
import { ROLE_LABEL, canEditRole, isAdminRole, isProcessing, overlayMismatches } from "./format";
import { neighbour, nextUntagged } from "./tagging";

type Filter = "ALL" | "SUSPECT" | "CORRECTED" | "OK";
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "SUSPECT", label: "可疑" },
  { key: "CORRECTED", label: "已校正" },
  { key: "OK", label: "正常" },
];

type View = "files" | "events" | "search" | "stats" | "map";
type Panel = "members" | "species" | "export" | "manage" | "projects" | "upload" | "users" | null;

const me = ref<MeResponse | null>(null);
const booting = ref(true);
const sessionNote = ref<string | null>(null);

const deployments = ref<DeploymentSummary[]>([]);
const deploymentId = ref<string>("");
const tz = ref("UTC");
const media = ref<MediaRow[]>([]);
const corrections = ref<CorrectionRow[]>([]);
const events = ref<EventRow[]>([]);
const species = ref<Species[]>([]);
const filter = ref<Filter>("ALL");
const view = ref<View>("files");
const panel = ref<Panel>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const playing = ref<PlayableMedia | null>(null);
const correcting = ref<MediaRow | null>(null);
const tagging = ref<EventRow | null>(null);
const showAccount = ref(false);

const current = computed(() => deployments.value.find((d) => d.id === deploymentId.value) ?? null);
const projectId = computed(() => current.value?.projectId ?? "");
const projectDeployments = computed(() => deployments.value.filter((d) => d.projectId === projectId.value));
const canEdit = computed(() => canEditRole(current.value?.role));
const isAdmin = computed(() => isAdminRole(current.value?.role));
const counts = computed(() => ({
  ALL: media.value.length,
  SUSPECT: media.value.filter((m) => m.timeStatus === "SUSPECT").length,
  CORRECTED: media.value.filter((m) => m.timeStatus === "CORRECTED").length,
  OK: media.value.filter((m) => m.timeStatus === "OK").length,
}));
const rows = computed(() =>
  filter.value === "ALL" ? media.value : media.value.filter((m) => m.timeStatus === filter.value),
);
const processingCount = computed(() => media.value.filter((m) => isProcessing(m.status)).length);
const nameMismatchCount = computed(() => overlayMismatches(media.value).length);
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
  species.value = [];
  correcting.value = null;
  tagging.value = null;
  playing.value = null;
  panel.value = null;
  showAccount.value = false;
  focusProjectId.value = "";
  error.value = null;
}

// A 401 from any data request means the session ended: back to the login form.
setUnauthorizedHandler(() => {
  if (!me.value) return;
  me.value = null;
  clearData();
  sessionNote.value = "登入已過期，請重新登入。";
});

async function loadDeployments() {
  deployments.value = await api.deployments();
  if (!deployments.value.some((d) => d.id === deploymentId.value)) deploymentId.value = deployments.value[0]?.id ?? "";
}

async function loadDeployment() {
  if (!deploymentId.value) {
    // The last deployment was deleted: do not leave its rows on screen.
    media.value = [];
    corrections.value = [];
    events.value = [];
    return;
  }
  const [m, c, e] = await Promise.all([
    api.media(deploymentId.value),
    api.corrections(deploymentId.value),
    api.events(deploymentId.value),
  ]);
  tz.value = m.timezone;
  media.value = m.media;
  corrections.value = c;
  events.value = e.events;
  // Keep an open tagging panel in step with the freshly loaded event.
  if (tagging.value) tagging.value = e.events.find((x) => x.id === tagging.value!.id) ?? null;
}

async function loadSpecies() {
  species.value = projectId.value ? await api.species(projectId.value) : [];
}

async function run(fn: () => Promise<void>) {
  error.value = null;
  try {
    await fn();
  } catch (e) {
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

watch(deploymentId, () => {
  tagNote.value = null;
  correcting.value = null;
  tagging.value = null;
  if (panel.value !== "manage") panel.value = null; // managing keeps its panel open while the selection moves
  filter.value = "ALL";
  void run(loadDeployment);
});
watch(projectId, () => void run(loadSpecies), { immediate: true });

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
    if (selectId) focusProjectId.value = selectId;
    else if (!me.value.projects.some((p) => p.id === focusProjectId.value)) focusProjectId.value = "";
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
const selectEvent = showEvent;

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
  const next = nextUntagged(events.value, tagging.value?.id ?? null);
  if (next) showEvent(next);
  else {
    tagging.value = null;
    tagNote.value = "這個布設的事件都標記完了。";
  }
}

/** ← / → in the tagging panel: the previous event, or the next one that still needs tagging. */
function onTagGo(direction: "next" | "prev") {
  const id = tagging.value?.id;
  if (!id) return;
  if (direction === "prev") {
    const prev = neighbour(events.value, id, -1);
    if (prev) showEvent(prev);
    return;
  }
  const next = nextUntagged(events.value, id);
  if (next) showEvent(next);
  else tagNote.value = "沒有其他還沒標記的事件了。";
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
  me.value = null;
  clearData();
  sessionNote.value = null;
}

function openPanel(p: Exclude<Panel, null>) {
  panel.value = panel.value === p ? null : p;
  correcting.value = null;
  tagging.value = null;
}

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

function startCorrection(row: MediaRow) {
  panel.value = null;
  correcting.value = row;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/** From a map popup: jump to that deployment's files. */
function openDeployment(id: string) {
  deploymentId.value = id;
  view.value = "files";
}
</script>

<template>
  <p v-if="booting" class="muted boot">載入中…</p>

  <template v-else-if="!me">
    <p v-if="sessionNote" class="session-note" role="status">{{ sessionNote }}</p>
    <LoginView @logged-in="enter" />
  </template>

  <div v-else class="app" :class="{ 'events-open': view === 'events' }">
    <header class="top">
      <h1>自動相機影片管理</h1>
      <div class="right">
        <label v-if="deployments.length" class="picker">
          布設
          <select v-model="deploymentId">
            <option v-for="d in deployments" :key="d.id" :value="d.id">
              {{ d.cameraName }}{{ d.locationName ? ` · ${d.locationName}` : "" }}（{{ d.mediaCount }} 個檔案）
            </option>
          </select>
        </label>
        <button :aria-pressed="panel === 'projects'" @click="openPanel('projects')">專案</button>
        <button v-if="me.user.isSuperuser" :aria-pressed="panel === 'users'" @click="openPanel('users')">使用者</button>
        <button v-if="me.projects.length" :aria-pressed="panel === 'manage'" @click="openPanel('manage')">
          相機與布設
        </button>
        <template v-if="current">
          <button v-if="canEdit" :aria-pressed="panel === 'upload'" @click="openPanel('upload')">匯入</button>
          <button :aria-pressed="panel === 'species'" @click="openPanel('species')">物種</button>
          <button :aria-pressed="panel === 'export'" @click="openPanel('export')">匯出</button>
          <button v-if="isAdmin" :aria-pressed="panel === 'members'" @click="openMembers(current.projectId)">成員</button>
        </template>
        <span class="who" :title="me.user.email">
          {{ me.user.name ?? me.user.email }}
          <span v-if="current" class="role">{{ ROLE_LABEL[current.role] }}</span>
        </span>
        <button class="link" @click="showAccount = !showAccount">帳號</button>
        <button @click="logout">登出</button>
      </div>
    </header>

    <main>
      <AccountPanel v-if="showAccount" :me="me" @close="showAccount = false" />

      <UsersPanel v-if="panel === 'users' && me.user.isSuperuser" :current-user-id="me.user.id" @close="panel = null" />

      <ProjectsPanel
        v-if="panel === 'projects'"
        :projects="me.projects"
        @close="panel = null"
        @changed="afterProjects"
        @members="openMembers"
      />

      <!-- Outside the deployment-dependent block too: a brand-new project has no deployment yet. -->
      <MembersPanel
        v-if="panel === 'members' && membersProject"
        :key="membersProject.id"
        :project-id="membersProject.id"
        :project-name="membersProject.name"
        :current-user-id="me.user.id"
        @close="panel = null"
      />

      <!-- Outside the deployment-dependent block: a project with no deployments yet must still reach it. -->
      <ManagePanel
        v-if="panel === 'manage'"
        :projects="me.projects"
        :initial-project-id="focusProjectId || (current?.projectId ?? '')"
        :deployments="deployments"
        :selected-deployment-id="deploymentId"
        :start-tab="deployments.length ? 'deployments' : 'cameras'"
        @close="panel = null"
        @changed="afterManage"
      />

      <p v-if="error" class="err" role="alert">
        無法載入：{{ error }}（請確認 API 已啟動：<code>pnpm dev:api</code>）
      </p>
      <p v-if="loading" class="muted">載入中…</p>

      <div v-else-if="!deployments.length && !error" class="empty">
        <p>目前沒有布設。</p>
        <p v-if="me.projects.length" class="muted">
          先到「相機與布設」新增相機，再建立布設，之後就能匯入影片。
          <button class="link" @click="panel = 'manage'">開啟相機與布設</button>
        </p>
        <p v-else class="muted">
          你還不屬於任何專案。可以自己建立一個，或請專案管理員把你加入。
          <button class="link" @click="panel = 'projects'">建立專案</button>
        </p>
      </div>

      <template v-else-if="current">
        <UploadPanel
          v-if="panel === 'upload' && canEdit"
          :key="current.id"
          :deployment-id="current.id"
          :deployment-label="`${current.cameraName}${current.locationName ? ` · ${current.locationName}` : ''}`"
          @close="panel = null"
          @changed="afterChange"
        />
        <SpeciesPanel
          v-if="panel === 'species'"
          :project-id="current.projectId"
          :project-name="current.projectName"
          :species="species"
          :can-edit="canEdit"
          @close="panel = null"
          @changed="afterTag"
        />
        <ExportPanel
          v-if="panel === 'export'"
          :key="current.projectId"
          :project-id="current.projectId"
          :project-name="current.projectName"
          :deployments="projectDeployments"
          :default-contributor="me.user.name ?? ''"
          @close="panel = null"
        />

        <section class="summary" aria-label="摘要">
          <span class="muted">{{ current.projectName }}</span>
          <span class="muted">時區 {{ tz }}</span>
          <span>共 {{ counts.ALL }} 個檔案</span>
          <span>{{ events.length }} 個事件</span>
          <span v-if="untaggedEvents" class="s-suspect">{{ untaggedEvents }} 個未標記</span>
          <span v-if="counts.SUSPECT" class="s-suspect">{{ counts.SUSPECT }} 個時間可疑</span>
          <span v-if="counts.CORRECTED" class="s-corrected">{{ counts.CORRECTED }} 個已校正</span>
          <span v-if="processingCount" class="muted">{{ processingCount }} 個縮圖/瀏覽版處理中…</span>
          <span v-if="failedCount" class="s-suspect">{{ failedCount }} 個轉檔失敗</span>
        </section>

        <div class="tabs" role="tablist" aria-label="檢視方式">
          <button role="tab" :aria-selected="view === 'files'" :class="{ on: view === 'files' }" @click="view = 'files'">
            檔案 <span class="n">{{ counts.ALL }}</span>
          </button>
          <button role="tab" :aria-selected="view === 'events'" :class="{ on: view === 'events' }" @click="view = 'events'">
            事件 <span class="n">{{ events.length }}</span>
          </button>
          <button role="tab" :aria-selected="view === 'search'" :class="{ on: view === 'search' }" @click="view = 'search'">
            搜尋全專案
          </button>
          <button role="tab" :aria-selected="view === 'stats'" :class="{ on: view === 'stats' }" @click="view = 'stats'">統計</button>
          <button role="tab" :aria-selected="view === 'map'" :class="{ on: view === 'map' }" @click="view = 'map'">地圖</button>
        </div>

        <SearchView
          v-if="view === 'search'"
          :key="current.projectId"
          :project-id="current.projectId"
          :deployments="projectDeployments"
          :species="species"
          @play="playing = $event"
        />

        <StatsView
          v-else-if="view === 'stats'"
          :key="current.projectId"
          :project-id="current.projectId"
          :deployments="projectDeployments"
        />

        <MapView
          v-else-if="view === 'map'"
          :key="current.projectId"
          :project-id="current.projectId"
          @open="openDeployment"
        />

        <template v-else-if="view === 'files'">
          <p v-if="counts.SUSPECT && !correcting" class="banner" role="status">
            <template v-if="canEdit">
              有 {{ counts.SUSPECT }} 個檔案的時間看起來不對。點「可疑」篩選後，對該列按「校正時間」。
            </template>
            <template v-else>
              有 {{ counts.SUSPECT }} 個檔案的時間看起來不對。你是「{{ ROLE_LABEL[current.role] }}」，請通知有編輯權限的成員校正。
            </template>
          </p>

          <p v-if="nameMismatchCount" class="banner" role="status">
            有 {{ nameMismatchCount }} 個檔案畫面上的相機名稱和「{{ current.cameraName }}」登錄的（{{ current.cameraOverlayName }}）不一樣，
            可能是 SD 卡放錯布設，請確認。
          </p>

          <CorrectionPanel
            v-if="correcting && canEdit"
            :key="correcting.id"
            :anchor="correcting"
            :all-media="media"
            :tz="tz"
            :deployment-id="deploymentId"
            @close="correcting = null"
            @applied="afterChange"
          />

          <nav class="filters" aria-label="篩選">
            <button
              v-for="f in FILTERS"
              :key="f.key"
              :class="{ on: filter === f.key }"
              :aria-pressed="filter === f.key"
              @click="filter = f.key"
            >
              {{ f.label }} <span class="n">{{ counts[f.key] }}</span>
            </button>
          </nav>

          <MediaTable
            :rows="rows"
            :tz="tz"
            :can-edit="canEdit"
            :active-anchor-id="correcting?.id ?? null"
            @play="playing = $event"
            @correct="startCorrection"
          />

          <CorrectionList :rows="corrections" :can-edit="canEdit" @revert="revert" />
        </template>

        <div v-else ref="splitEl" class="split">
          <aside ref="listCol" class="list-col" aria-label="事件清單">
            <EventsView
              :events="events"
              :tz="tz"
              :can-edit="canEdit"
              :active-event-id="tagging?.id ?? null"
              @select="selectEvent"
              @blank="markBlank"
            />
          </aside>
          <section ref="detailEl" class="detail-col">
            <p v-if="tagNote" class="ok" role="status">{{ tagNote }}</p>
            <TagPanel
              v-if="tagging"
              :event="tagging"
              :species="species"
              :project-id="current.projectId"
              :tz="tz"
              :readonly="!canEdit"
              :next-event="nextUntagged(events, tagging.id)"
              @close="tagging = null"
              @changed="onTagChanged"
              @go="onTagGo"
            />
            <div v-else class="placeholder muted">
              <p>
                <template v-if="events.length">點左邊的事件，就會在這裡播放影片{{ canEdit ? "並開始標記" : "" }}。</template>
                <template v-else>這個布設還沒有事件。先匯入影片。</template>
              </p>
            </div>
          </section>
        </div>
      </template>
    </main>

    <VideoDialog v-if="playing" :key="playing.id" :media="playing" @close="playing = null" />
  </div>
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
  max-width: 1440px;
  margin: 0 auto;
  padding: 0 20px 48px;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 20px 0;
}
.right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.right button[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--ok-bg);
}
h1 {
  font-size: 1.25rem;
  margin: 0;
}
.picker {
  display: flex;
  align-items: center;
  gap: 8px;
}
.who {
  font-size: 0.9rem;
}
.role {
  margin-left: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--corrected-bg);
  color: var(--corrected);
  font-size: 0.75rem;
  font-weight: 600;
}
.summary {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.s-suspect {
  color: var(--suspect);
  font-weight: 600;
}
.s-corrected {
  color: var(--corrected);
  font-weight: 600;
}
.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 14px;
}
.tabs button {
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: none;
  padding: 8px 16px;
  font-weight: 600;
  color: var(--muted);
}
.tabs button.on {
  color: var(--text);
  border-bottom-color: var(--accent);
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
  gap: 8px;
  margin-bottom: 12px;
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
.split {
  display: grid;
  grid-template-columns: minmax(230px, 290px) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  /* min-height is set by fitListColumn(): just tall enough for the list to reach the bottom of the window */
}
/* The page's usual bottom padding would stop the list short of the window edge at the end of the page. */
.app.events-open {
  padding-bottom: 8px;
}
.list-col {
  position: sticky;
  top: 8px;
  /* as tall as the visible content area: fitListColumn() sets --list-h from where the column is now to the bottom of the window */
  height: var(--list-h, calc(100vh - 16px));
  overflow-y: auto; /* the list scrolls by itself, so the open event stays in view */
  padding-right: 4px;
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
@media (max-width: 900px) {
  .split {
    grid-template-columns: 1fr;
  }
  .list-col {
    position: static;
    height: auto;
    max-height: 360px;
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
