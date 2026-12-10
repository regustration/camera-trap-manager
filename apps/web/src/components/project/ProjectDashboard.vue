<script setup lang="ts">
// The project's home: what needs doing, how work is going, and when people last did something.
import { computed, ref, watch } from "vue";
import { api, type DayCounts, type ProjectDashboard } from "@/api";
import { ago, progressPct } from "@/lib/project/calendar";
import { formatInstant } from "@/lib/format";
import ActivityCalendar from "./ActivityCalendar.vue";
import type { PageKey } from "@/components/layout/Sidebar.vue";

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

<template lang="pug">
  .dash
    p.err(v-if="error" role="alert")
      | 無法載入：{{ error }} 
      button.link(@click="load") 重試
    p.muted(v-else-if="loading && !data") 載入中…
    template(v-else-if="data")
      //- ============================================ what needs doing
      section.todo(aria-label="待辦")
        template(v-if="todos.length")
          button.todo-item(
            v-for="t in todos"
            :key="t.key"
            type="button"
            :class="t.tone"
            @click="emit('go', t.page)"
          )
            strong {{ t.n }}
            |  {{ t.label }} 
            span(aria-hidden="true") →
        p.all-good(v-else-if="data.mediaCount") 目前沒有待辦：事件都標記完了，時間也沒有問題。
        p.muted(v-else)
          | 這個專案還沒有資料。 
          button.link(v-if="canUpload && data.deploymentCount" @click="emit('go', 'upload')") 匯入第一批檔案
          button.link(v-else-if="!data.deploymentCount" @click="emit('go', 'manage')") 先建立相機與布設
      //- ============================================ numbers
      section.tiles(aria-label="概況")
        .tile
          span.v {{ data.mediaCount.toLocaleString() }}
          span.k 檔案
        .tile
          span.v {{ data.eventCount.toLocaleString() }}
          span.k 事件
        .tile
          span.v {{ progressPct(data.eventCount, data.untaggedEventCount) }}%
          span.k 標記完成度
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
        table(v-if="data.deployments.length")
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
                span.muted.small {{ d.untaggedEventCount ? `還有 ${d.untaggedEventCount} 個未標記` : d.eventCount ? "全部標記完" : "沒有事件" }}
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
                .muted.small(v-if="b.eventCount") {{ b.untaggedEventCount ? `還有 ${b.untaggedEventCount} 個事件待標記` : "事件都標記完了" }}（共 {{ b.eventCount }} 個）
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
