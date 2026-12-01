<script setup lang="ts">
// The project's home: what needs doing, how work is going, and when people last did something.
import { computed, ref, watch } from "vue";
import { api, type DayCounts, type ProjectDashboard } from "../api";
import { ago, progressPct } from "../calendar";
import { formatInstant } from "../format";
import ActivityCalendar from "./ActivityCalendar.vue";
import type { PageKey } from "./Sidebar.vue";

const props = defineProps<{ projectId: string; projectName: string; canUpload: boolean }>();
/** Go to a page, optionally on a particular deployment. */
const emit = defineEmits<{ go: [page: PageKey, deploymentId?: string] }>();

const data = ref<ProjectDashboard | null>(null);
const error = ref<string | null>(null);
const loading = ref(true);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    data.value = await api.projectDashboard(props.projectId);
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

const STATUS: Record<string, string> = { UPLOADING: "上傳中", PROCESSING: "處理中", REVIEW: "待檢查", DONE: "完成" };

interface Todo {
  key: string;
  label: string;
  n: number;
  page: PageKey;
  tone: "warn" | "info";
}
const todos = computed<Todo[]>(() => {
  const d = data.value;
  if (!d) return [];
  return [
    { key: "untagged", label: "個事件還沒標記", n: d.untaggedEventCount, page: "events" as PageKey, tone: "warn" as const },
    { key: "suspect", label: "個檔案時間可疑", n: d.suspectCount, page: "files" as PageKey, tone: "warn" as const },
    { key: "failed", label: "個檔案轉檔失敗", n: d.failedCount, page: "files" as PageKey, tone: "warn" as const },
    { key: "backup", label: "個檔案等待備份", n: d.pendingBackupCount, page: "events" as PageKey, tone: "info" as const },
  ].filter((t) => t.n > 0);
});

const place = (x: { cameraName?: string; camera?: string | null; locationName: string | null }) =>
  `${x.cameraName ?? x.camera ?? "—"}${x.locationName ? ` · ${x.locationName}` : ""}`;
</script>

<template>
  <div class="dash">
    <p v-if="error" class="err" role="alert">無法載入：{{ error }} <button class="link" @click="load">重試</button></p>
    <p v-else-if="loading && !data" class="muted">載入中…</p>

    <template v-else-if="data">
      <!-- ============================================ what needs doing -->
      <section class="todo" aria-label="待辦">
        <template v-if="todos.length">
          <button
            v-for="t in todos"
            :key="t.key"
            type="button"
            class="todo-item"
            :class="t.tone"
            @click="emit('go', t.page)"
          >
            <strong>{{ t.n }}</strong> {{ t.label }} <span aria-hidden="true">→</span>
          </button>
        </template>
        <p v-else-if="data.mediaCount" class="all-good">目前沒有待辦：事件都標記完了，時間也沒有問題。</p>
        <p v-else class="muted">
          這個專案還沒有資料。
          <button v-if="canUpload && data.deploymentCount" class="link" @click="emit('go', 'upload')">匯入第一批檔案</button>
          <button v-else-if="!data.deploymentCount" class="link" @click="emit('go', 'manage')">先建立相機與布設</button>
        </p>
      </section>

      <!-- ============================================ numbers -->
      <section class="tiles" aria-label="概況">
        <div class="tile"><span class="v">{{ data.mediaCount.toLocaleString() }}</span><span class="k">檔案</span></div>
        <div class="tile"><span class="v">{{ data.eventCount.toLocaleString() }}</span><span class="k">事件</span></div>
        <div class="tile">
          <span class="v">{{ progressPct(data.eventCount, data.untaggedEventCount) }}%</span>
          <span class="k">標記完成度</span>
        </div>
        <div class="tile"><span class="v">{{ data.deploymentCount }}</span><span class="k">布設 · {{ data.cameraCount }} 台相機</span></div>
        <div class="tile"><span class="v small">{{ ago(data.lastImportAt) }}</span><span class="k">最近匯入</span></div>
        <div class="tile"><span class="v small">{{ ago(data.lastTaggedAt) }}</span><span class="k">最近標記</span></div>
      </section>

      <!-- ============================================ calendar -->
      <section class="card" aria-label="活動紀錄">
        <header>
          <h2>活動紀錄</h2>
          <div class="modes" role="tablist" aria-label="活動類型">
            <button
              v-for="m in MODES"
              :key="m.key"
              type="button"
              role="tab"
              :aria-selected="mode === m.key"
              :class="{ on: mode === m.key }"
              :title="m.hint"
              @click="mode = m.key"
            >
              {{ m.label }}
            </button>
          </div>
        </header>
        <p class="muted hint">{{ modeInfo.hint }}。日期依你的時區（{{ data.tz }}）。</p>
        <ActivityCalendar :counts="counts" :end-day="data.today" :days="data.calendarDays" :unit="modeInfo.unit" />
      </section>

      <!-- ============================================ deployments -->
      <section class="card" aria-label="各布設進度">
        <header><h2>各布設進度</h2></header>
        <table v-if="data.deployments.length">
          <thead>
            <tr>
              <th>相機 · 樣區</th>
              <th class="num">檔案</th>
              <th>標記進度</th>
              <th class="num">時間可疑</th>
              <th>最後一個檔案</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in data.deployments" :key="d.id">
              <td>{{ place(d) }}</td>
              <td class="num">{{ d.mediaCount }}</td>
              <td>
                <div class="bar" :title="`${d.eventCount - d.untaggedEventCount} / ${d.eventCount} 個事件已標記`">
                  <span :style="{ width: progressPct(d.eventCount, d.untaggedEventCount) + '%' }" />
                </div>
                <span class="muted small">
                  {{ d.untaggedEventCount ? `還有 ${d.untaggedEventCount} 個未標記` : d.eventCount ? "全部標記完" : "沒有事件" }}
                </span>
              </td>
              <td class="num" :class="{ warn: d.suspectCount }">{{ d.suspectCount || "—" }}</td>
              <td class="muted">{{ d.lastMediaAt ? formatInstant(d.lastMediaAt, d.timezone).slice(0, 10) : "—" }}</td>
              <td class="end">
                <button v-if="d.untaggedEventCount" type="button" class="primary" @click="emit('go', 'events', d.id)">標記</button>
                <button v-else type="button" class="link" @click="emit('go', 'files', d.id)">檔案</button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="muted">還沒有布設。</p>
      </section>

      <div class="two">
        <section class="card" aria-label="最近匯入">
          <header><h2>最近匯入</h2></header>
          <ul v-if="data.recentBatches.length" class="list">
            <li v-for="b in data.recentBatches" :key="b.id">
              <div>
                <strong>{{ b.name ?? `${b.fileCount} 個檔案` }}</strong>
                <span class="muted"> · {{ b.name ? `${b.fileCount} 個檔案 · ` : "" }}{{ place(b) }}</span>
                <div v-if="b.eventCount" class="muted small">
                  {{ b.untaggedEventCount ? `還有 ${b.untaggedEventCount} 個事件待標記` : "事件都標記完了" }}（共 {{ b.eventCount }} 個）
                </div>
                <div class="muted small">{{ b.uploadedBy }} · {{ ago(b.createdAt) }}</div>
              </div>
              <span class="status" :class="b.status">{{ STATUS[b.status] ?? b.status }}</span>
            </li>
          </ul>
          <p v-else class="muted">還沒有匯入紀錄。</p>
        </section>

        <section class="card" aria-label="誰在標記">
          <header><h2>近 {{ data.contributorDays }} 天誰在標記</h2></header>
          <ul v-if="data.contributors.length" class="list">
            <li v-for="c in data.contributors" :key="c.name">
              <div>
                <strong>{{ c.name }}</strong>
                <div class="muted small">最後一次 {{ ago(c.lastAt) }}</div>
              </div>
              <span class="num">{{ c.count }} 筆</span>
            </li>
          </ul>
          <p v-else class="muted">這段期間沒有人標記。</p>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.dash {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.todo {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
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
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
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
.tile .v.small {
  font-size: 1.15rem;
  padding: 6px 0 4px;
}
.tile .k {
  color: var(--muted);
  font-size: 0.85rem;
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
  font-size: 0.85rem;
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
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
}
th {
  font-size: 0.8rem;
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
  font-size: 0.8rem;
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
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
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
  font-size: 0.75rem;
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
}
.err {
  color: var(--danger);
}
</style>
