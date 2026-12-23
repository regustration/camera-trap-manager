<script setup lang="ts">
// The project's home: what needs doing, how work is going, and when people last did something.
import { computed, ref, watch } from "vue";
import { api, type DayCounts, type ProjectBatch, type ProjectDashboard, type Recovery } from "@/api";
import { batchTitle } from "@/lib/batches";
import { ago, progressPct } from "@/lib/project/calendar";
import { formatInstant } from "@/lib/format";
import ActivityCalendar from "./ActivityCalendar.vue";
import { TRIPS_OPEN, remember } from "@/lib/viewMemory";
import ReminderStrip from "@/components/trips/ReminderStrip.vue";
import type { PageKey } from "@/components/layout/Sidebar.vue";

const props = defineProps<{ projectId: string; projectName: string; canUpload: boolean }>();
/** Go to a page, optionally on a particular deployment, batch ("" = all of the deployment's batches) and files filter. */
const emit = defineEmits<{
  go: [page: PageKey, deploymentId?: string, batchId?: string, filter?: string];
  /** Open the project's 相機與布設 settings. */
  "setup-cameras": [];
}>();
/** A reminder opens 回收管理 on its outing (the id is handed over in memory; the page takes it out once). */
function openTrips(tripId?: string) {
  if (tripId) remember(TRIPS_OPEN, tripId);
  emit("go", "trips");
}

const data = ref<ProjectDashboard | null>(null);
// Per-batch state (events still to tag, curation) is the reliable source for the batch to-dos; null = could not be read.
const batches = ref<ProjectBatch[] | null>(null);
// Collected cards still to import: the same list 回收管理 → 待匯入 shows (null = could not be read).
const recovery = ref<Recovery | null>(null);
const error = ref<string | null>(null);
const loading = ref(true);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    const [d, b, r] = await Promise.all([
      api.projectDashboard(props.projectId),
      api.batches(props.projectId).catch(() => null),
      api.recovery(props.projectId).catch(() => null),
    ]);
    data.value = d;
    recovery.value = r;
    batches.value = b?.batches ?? null;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
watch(() => props.projectId, load, { immediate: true });

type Mode = "tagged" | "imported" | "captured";
const MODES: Array<{ key: Mode; label: string; unit: string; hint: string }> = [
  { key: "tagged", label: "標記", unit: "筆標記", hint: "每天有多少標記被記錄下來" },
  { key: "imported", label: "匯入", unit: "個檔案", hint: "每天匯入了多少檔案" },
  { key: "captured", label: "拍攝", unit: "個事件", hint: "相機每天拍到多少事件（依各布設自己的日期）" },
];
const mode = ref<Mode>("tagged");
const modeInfo = computed(() => MODES.find((m) => m.key === mode.value)!);
const counts = computed<DayCounts>(() => data.value?.activity[mode.value] ?? {});

const STATUS: Record<string, string> = { UPLOADING: "上傳中", PROCESSING: "處理中", REVIEW: "匯入時有時間警示", DONE: "完成" };

interface TodoTarget {
  key: string;
  label: string;
  n: number;
  deploymentId: string;
  batchId: string;
  filter?: string;
}
interface Todo {
  key: string;
  /** Text after the number. */
  label: string;
  n: number;
  page: PageKey;
  tone: "warn" | "info";
  /** Where it applies. One target opens it straight away, several are listed first; none = the page itself. */
  targets: TodoTarget[];
}
const nameOf = (b: ProjectBatch) => `${b.cameraName}${b.locationName ? ` · ${b.locationName}` : ""} · 批次 ${batchTitle(b)}`;

/** Batches whose events are all tagged but that are still "整理中": waiting for a person to mark them completed. */
const toConfirm = computed(() => (batches.value ?? []).filter((b) => b.curation === "IN_PROGRESS" && b.eventCount > 0 && b.untaggedEventCount === 0));
/** Import records that ended with a time warning. History: it does not say how many files are suspect now. */
const importWarnings = computed(() => data.value?.recentBatches.filter((b) => b.status === "REVIEW") ?? []);

const todos = computed<Todo[]>(() => {
  const d = data.value;
  if (!d) return [];
  const list: Todo[] = [];
  // cards collected but not imported: the first thing after due dates (those are the strip above)
  const waiting = recovery.value?.pending.length ?? 0;
  if (waiting > 0) {
    const c = recovery.value!.counts;
    const detail = [c.none && `${c.none} 張待匯入`, c.running && `${c.running} 張匯入中`, c.partial && `${c.partial} 張缺件`, c.failed && `${c.failed} 張匯入失敗`].filter(Boolean).join("、");
    list.push({ key: "import", label: `張回收的記憶卡還沒匯入完成（${detail}）`, n: waiting, page: "trips", tone: "warn", targets: [] });
  }
  // events still to tag: by batch when the batch list is there, else by deployment
  const untaggedTargets: TodoTarget[] = batches.value
    ? batches.value
        .filter((b) => b.untaggedEventCount > 0)
        .map((b) => ({ key: b.id, label: nameOf(b), n: b.untaggedEventCount, deploymentId: b.deploymentId, batchId: b.id }))
    : d.deployments
        .filter((x) => x.untaggedEventCount > 0)
        .map((x) => ({ key: x.id, label: place(x), n: x.untaggedEventCount, deploymentId: x.id, batchId: "" }));
  if (d.untaggedEventCount > 0)
    list.push({ key: "untagged", label: "個事件還沒標記", n: d.untaggedEventCount, page: "events", tone: "warn", targets: untaggedTargets });
  // suspect times right now: counted per deployment (all its batches)
  const suspectTargets = d.deployments
    .filter((x) => x.suspectCount > 0)
    .map((x) => ({ key: x.id, label: `${place(x)}（全部批次）`, n: x.suspectCount, deploymentId: x.id, batchId: "", filter: "SUSPECT" }));
  if (d.suspectCount > 0)
    list.push({ key: "suspect", label: "個檔案目前時間可疑", n: d.suspectCount, page: "files", tone: "warn", targets: suspectTargets });
  if (d.failedCount > 0) list.push({ key: "failed", label: "個檔案轉檔失敗", n: d.failedCount, page: "files", tone: "warn", targets: [] });
  if (toConfirm.value.length)
    list.push({
      key: "confirm",
      label: "個批次待確認（事件已標完，還沒按「標記完成」）",
      n: toConfirm.value.length,
      page: "batches",
      tone: "info",
      targets: [],
    });
  if (d.pendingBackupCount > 0) list.push({ key: "backup", label: "個檔案等待備份", n: d.pendingBackupCount, page: "events", tone: "info", targets: [] });
  return list;
});

/** The one-line state under the page: each fact on its own, so "all tagged" never reads as "nothing left to do". */
const statusLine = computed(() => {
  const d = data.value;
  if (!d || !d.mediaCount) return "";
  const parts: string[] = [];
  parts.push(d.untaggedEventCount ? `${d.eventCount - d.untaggedEventCount} / ${d.eventCount} 個事件已標記` : `事件已全數標記（${d.eventCount} 個）`);
  if (!d.suspectCount) parts.push("目前沒有時間可疑的檔案");
  return parts.join("，") + "。";
});

/** Pick a to-do: one target opens at once, several are listed to choose from. */
const openTodo = ref("");
function pickTodo(t: Todo) {
  if (t.targets.length === 1) {
    const x = t.targets[0]!;
    emit("go", t.page, x.deploymentId, x.batchId, x.filter);
  } else if (t.targets.length > 1) openTodo.value = openTodo.value === t.key ? "" : t.key;
  else if (t.key === "import") emit("go", "trips", undefined, undefined, "import");
  else emit("go", t.page);
}

const place = (x: { cameraName?: string; camera?: string | null; locationName: string | null }) =>
  `${x.cameraName ?? x.camera ?? "—"}${x.locationName ? ` · ${x.locationName}` : ""}`;
</script>

<template lang="pug">
  .dash
    p.err(v-if="error" role="alert")
      | 無法載入：{{ error }} 
      button.link(@click="load") 重試
    p.muted(v-else-if="loading && !data") 載入中…
    template(v-else-if="data")
      //- ============================================ collection reminders (due dates first)
      ReminderStrip(:project-id="projectId" @open="openTrips")
      //- ============================================ what needs doing
      section.todo(aria-label="待辦")
        p.status-line(v-if="statusLine") {{ statusLine }}
        .todo-row(v-if="todos.length")
          .todo-one(v-for="t in todos" :key="t.key")
            button.todo-item(
              type="button"
              :class="t.tone"
              :aria-expanded="t.targets.length > 1 ? openTodo === t.key : undefined"
              @click="pickTodo(t)"
            )
              strong {{ t.n }}
              |  {{ t.label }}
              span.todo-arrow(aria-hidden="true") {{ t.targets.length > 1 ? (openTodo === t.key ? "▴" : "▾") : "→" }}
        ul.todo-targets(v-for="t in todos.filter((x) => x.targets.length > 1 && openTodo === x.key)" :key="t.key" :aria-label="t.label")
          li(v-for="x in t.targets" :key="x.key")
            button.link(type="button" @click="emit('go', t.page, x.deploymentId, x.batchId, x.filter)") {{ x.label }}
            span.muted.small  · {{ x.n }} 個
        p.warn-note(v-if="importWarnings.length")
          | {{ importWarnings.length }} 筆最近匯入在匯入時出現過時間警示。這是歷史紀錄，不代表現在還有可疑檔案；目前的數量看上面的「時間可疑」。
        p.muted(v-if="!data.mediaCount")
          | 這個專案還沒有資料。 
          button.link(v-if="canUpload && data.deploymentCount" @click="emit('go', 'upload')") 匯入第一批檔案
          button.link(v-else-if="!data.deploymentCount" @click="emit('setup-cameras')") 先建立相機與布設
      //- ============================================ numbers
      section.tiles(aria-label="概況")
        .tile
          span.v {{ data.mediaCount.toLocaleString() }}
          span.k 檔案（全專案）
        .tile
          span.v {{ data.eventCount.toLocaleString() }}
          span.k 事件（{{ data.untaggedEventCount.toLocaleString() }} 個未標記）
        .tile
          span.v {{ progressPct(data.eventCount, data.untaggedEventCount) }}%
          span.k 事件標記完成度
        .tile
          span.v {{ data.deploymentCount }}
          span.k 布設 · {{ data.cameraCount }} 台相機
        .tile
          span.v.small {{ ago(data.lastImportAt) }}
          span.k 最近匯入
        .tile
          span.v.small {{ ago(data.lastTaggedAt) }}
          span.k 最近標記
      //- ============================================ calendar
      section.card(aria-label="活動紀錄")
        header
          h2 活動紀錄
          .modes(role="tablist" aria-label="活動類型")
            button(
              v-for="m in MODES"
              :key="m.key"
              type="button"
              role="tab"
              :aria-selected="mode === m.key"
              :class="{ on: mode === m.key }"
              :title="m.hint"
              @click="mode = m.key"
            ) {{ m.label }}
        p.muted.hint {{ modeInfo.hint }}。日期依你的時區（{{ data.tz }}）。
        ActivityCalendar(:counts="counts" :end-day="data.today" :days="data.calendarDays" :unit="modeInfo.unit")
      //- ============================================ deployments
      section.card(aria-label="各布設進度")
        header
          h2 各布設進度
        .scroll(v-if="data.deployments.length")
          table
            thead
              tr
                th 相機 · 樣區
                th.num 檔案
                th 標記進度
                th.num 時間可疑
                th 最後一個檔案
                th
            tbody
              tr(v-for="d in data.deployments" :key="d.id")
                td {{ place(d) }}
                td.num {{ d.mediaCount }}
                td
                  .bar(:title="`${d.eventCount - d.untaggedEventCount} / ${d.eventCount} 個事件已標記`")
                    span(:style="{ width: progressPct(d.eventCount, d.untaggedEventCount) + '%' }")
                  span.muted.small {{ d.untaggedEventCount ? `還有 ${d.untaggedEventCount} 個未標記` : d.eventCount ? "事件已全數標記" : "沒有事件" }}
                td.num(:class="{ warn: d.suspectCount }") {{ d.suspectCount || "—" }}
                td.muted {{ d.lastMediaAt ? formatInstant(d.lastMediaAt, d.timezone).slice(0, 10) : "—" }}
                td.end
                  button.primary(v-if="d.untaggedEventCount" type="button" @click="emit('go', 'events', d.id)") 標記
                  button.link(v-else type="button" @click="emit('go', 'files', d.id)") 檔案
        p.muted(v-else) 還沒有布設。
      .two
        section.card(aria-label="最近匯入")
          header
            h2 最近匯入
          ul.list(v-if="data.recentBatches.length")
            li(v-for="b in data.recentBatches" :key="b.id")
              div
                strong {{ b.name ?? `${b.fileCount} 個檔案` }}
                span.muted · {{ b.name ? `${b.fileCount} 個檔案 · ` : "" }}{{ place(b) }}
                .muted.small(v-if="b.eventCount") {{ b.untaggedEventCount ? `還有 ${b.untaggedEventCount} 個事件待標記` : "事件已全數標記" }}（共 {{ b.eventCount }} 個）
                .muted.small {{ b.uploadedBy }} · {{ ago(b.createdAt) }}
              span.status(:class="b.status") {{ STATUS[b.status] ?? b.status }}
          p.muted(v-else) 還沒有匯入紀錄。
        section.card(aria-label="誰在標記")
          header
            h2 近 {{ data.contributorDays }} 天誰在標記
          ul.list(v-if="data.contributors.length")
            li(v-for="c in data.contributors" :key="c.name")
              div
                strong {{ c.name }}
                .muted.small 最後一次 {{ ago(c.lastAt) }}
              span.num {{ c.count }} 筆
          p.muted(v-else) 這段期間沒有人標記。
</template>

<style scoped>
.dash {
  display: flex;
  flex-direction: column;
  gap: 16px;
  container-type: inline-size; /* the layout follows the room the page has (sidebar open or not), not the window */
}
.todo {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.status-line {
  margin: 0;
  color: var(--ok);
  font-weight: 600;
}
.todo-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.todo-targets {
  list-style: none;
  margin: 0;
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.todo-targets li {
  padding: 3px 0;
}
.warn-note {
  margin: 0;
  color: var(--suspect);
  font-size: 0.93rem;
}
.todo-arrow {
  margin-left: 0.35em;
}
.todo-item {
  padding: 8px 14px;
  border-radius: 999px;
}
.todo-item.warn {
  background: var(--suspect-bg);
  color: var(--suspect);
  border-color: transparent;
}
.todo-item.info {
  background: var(--corrected-bg);
  color: var(--corrected);
  border-color: transparent;
}
.all-good {
  margin: 0;
  color: var(--ok);
  font-weight: 600;
}
/* 2 columns on a narrow page, 3 in the middle, 6 when it is wide: never a 5 + 1 row */
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
@container (min-width: 560px) {
  .tiles {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (min-width: 980px) {
  .tiles {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
.tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.tile .v {
  font-size: 1.6rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.tile .v {
  line-height: 1.35;
}
.tile .v.small {
  font-size: 1.15rem;
  line-height: 1.35;
  padding: 0.3rem 0; /* same box height as the big numbers, so the labels line up across the row */
}
.tile .k {
  color: var(--muted);
  font-size: 0.93rem;
}
.card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 14px 16px;
  min-width: 0;
}
.card header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.hint {
  margin: 0 0 10px;
  font-size: 0.93rem;
}
.modes {
  display: flex;
  gap: 4px;
}
.modes button.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
/* only the table scrolls sideways on a phone; the camera name stays visible */
.scroll {
  overflow-x: auto;
}
table {
  width: 100%;
  min-width: 560px;
  border-collapse: collapse;
}
tbody td:first-child {
  position: sticky;
  left: 0;
  background: var(--surface);
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
}
th {
  font-size: 0.9rem;
  color: var(--muted);
  font-weight: 600;
}
tr:last-child td {
  border-bottom: none;
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
td.warn {
  color: var(--suspect);
  font-weight: 700;
}
.end {
  text-align: right;
  white-space: nowrap;
}
.small {
  font-size: 0.9rem;
}
.bar {
  height: 8px;
  min-width: 90px;
  border-radius: 999px;
  background: var(--line);
  overflow: hidden;
  margin-bottom: 3px;
}
.bar span {
  display: block;
  height: 100%;
  background: var(--accent);
}
.two {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
  gap: 16px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.list li:last-child {
  border-bottom: none;
}
.status {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.9rem;
  font-weight: 600;
  background: var(--corrected-bg);
  color: var(--corrected);
}
.status.DONE {
  background: var(--ok-bg);
  color: var(--ok);
}
.status.REVIEW {
  background: var(--suspect-bg);
  color: var(--suspect);
  text-align: center;
}
.list li > div {
  min-width: 0;
}
.err {
  color: var(--danger);
}
</style>
