<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch, defineAsyncComponent } from "vue";
import { ApiError, api, type DeploymentSummary, type ProjectStats } from "@/api";
import { HOUR_EDGE_TICKS, hourBars, monthLabel } from "@/lib/analysis/charts";
import { formatInstant } from "@/lib/format";
import DateField from "@/components/shared/DateField.vue";
import { dayModel } from "@/lib/dateModel";
import { METRIC_TEXT, type Metric, abundance } from "@/lib/analysis/metric";
import AccumulationChart from "./AccumulationChart.vue";
import ActivityHeatmap from "./ActivityHeatmap.vue";
import BarChart from "./BarChart.vue";
import DeploymentBars from "./DeploymentBars.vue";
import EffortTimeline from "./EffortTimeline.vue";
import SpeciesBars from "./SpeciesBars.vue";
import TrendChart from "./TrendChart.vue";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{ projectId: string; deployments: DeploymentSummary[] }>();

const f = reactive({ from: "", to: "", deployment: "", gap: 30 });
const fromModel = dayModel(() => f.from, (v) => (f.from = v));
const toModel = dayModel(() => f.to, (v) => (f.to = v));
const metric = ref<Metric>("RAI");
// Taiwanese reports (OI) merge records within 1 hour; RAI work usually uses 30 minutes.
watch(metric, (m) => (f.gap = m === "OI" ? 60 : 30));
const idx = (detections: number, days: number) => abundance(metric.value, detections, days);
const stats = ref<ProjectStats | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const picked = ref<string | null>(null); // species row shown in the activity chart; null = all together
let ticket = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const dateProblem = computed(() => (f.from && f.to && f.from > f.to ? "起始日期不能晚於結束日期" : null));
const gapOk = computed(() => Number.isInteger(f.gap) && f.gap >= 1 && f.gap <= 1440);
const metricOptions = [
  { value: "RAI", label: "RAI（次 / 100 台日）" },
  { value: "OI", label: "OI 出現指數（次 / 1000 小時）" },
];
const deploymentOptions = computed(() => [{ value: "", label: "全部" }, ...props.deployments.map((d) => ({ value: d.id, label: label(d) }))]);
const label = (d: DeploymentSummary) => `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`;

async function load() {
  if (dateProblem.value || !gapOk.value) return;
  const mine = ++ticket;
  loading.value = true;
  error.value = null;
  try {
    const r = await api.stats(props.projectId, { from: f.from, to: f.to, deployment: f.deployment, gap: f.gap });
    if (mine !== ticket) return;
    stats.value = r;
    if (picked.value !== null && !r.species.some((s) => key(s) === picked.value)) picked.value = null;
  } catch (e) {
    if (mine !== ticket) return;
    if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message;
  } finally {
    if (mine === ticket) loading.value = false;
  }
}

watch(
  () => ({ ...f }),
  () => {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), 250);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  ticket++;
});

const key = (s: { speciesId: string | null }) => s.speciesId ?? "__none__";
const chosen = computed(() => stats.value?.species.find((s) => key(s) === picked.value) ?? null);
const hourlyBars = computed(() =>
  hourBars(chosen.value?.hourly ?? stats.value?.hourly ?? new Array<number>(24).fill(0)),
);
const monthlyBars = computed(() => (stats.value?.monthly ?? []).map((m) => ({ label: monthLabel(m.month), value: m.detections })));
const maxRai = computed(() => Math.max(0, ...(stats.value?.species.map((s) => idx(s.detections, stats.value!.summary.cameraDays) ?? 0) ?? [])));

const num = (n: number | null, digits = 1) => (n === null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits }));
const when = (iso: string) => formatInstant(iso, props.deployments.find((d) => d.id === f.deployment)?.timezone ?? props.deployments[0]?.timezone ?? "UTC").slice(0, 10);
const clear = () => {
  metric.value = "RAI";
  Object.assign(f, { from: "", to: "", deployment: "", gap: 30 });
};
const filtered = computed(() => f.from !== "" || f.to !== "" || f.deployment !== "" || f.gap !== 30 || metric.value !== "RAI");
</script>

<template lang="pug">
  div
    form.filters(aria-label="統計條件" @submit.prevent="load")
      .field
        span.field__label 從
        DateField(v-model="fromModel" label="從")
      .field
        span.field__label 到
        DateField(v-model="toModel" label="到")
      label
        | 布設 
        UiSelect(v-model="f.deployment" label="布設" :options="deploymentOptions")
      label(title="同一個布設、同一個物種的紀錄，彼此間隔在這段時間內就算同一次偵測")
        | 獨立偵測間隔（分鐘） 
        input(v-model.number="f.gap" type="number" min="1" max="1440" step="1" required)
      label(title="RAI：每 100 個攝影日；OI（台灣常用）：每 1000 個相機工作小時。選 OI 時間隔會自動改成 60 分鐘")
        | 豐度指標 
        UiSelect(v-model="metric" label="豐度指標" :options="metricOptions")
      button.link(type="button" :disabled="!filtered" @click="clear") 還原預設
    p.err(v-if="dateProblem" role="alert") {{ dateProblem }}
    p.err(v-if="!gapOk" role="alert") 間隔請填 1 到 1440 分鐘
    p.err(v-if="error" role="alert") {{ error }}
    p.muted(v-if="loading && !stats") 計算中…
    template(v-if="stats")
      p.banner(v-if="stats.summary.untaggedEvents" role="status") 還有 {{ stats.summary.untaggedEvents }} 個事件沒有標記，統計只算已標記為動物的紀錄；標記完成後數字才完整。
      section.tiles(aria-label="摘要")
        .tile
          span.v {{ stats.summary.deployments }}
          span.l 布設
        .tile
          span.v {{ num(stats.summary.cameraDays) }}
          span.l(title="每台相機放出去的天數加總") 攝影日數
        .tile
          span.v {{ stats.summary.files.toLocaleString("en-US") }}
          span.l 檔案
        .tile
          span.v {{ stats.summary.detections.toLocaleString("en-US") }}
          span.l(title="同一布設同一物種，間隔不超過設定時間的紀錄只算一次") 獨立偵測
        .tile
          span.v {{ stats.summary.speciesCount }}
          span.l 物種
        .tile
          span.v {{ num(idx(stats.summary.detections, stats.summary.cameraDays)) }}
          span.l(:title="METRIC_TEXT[metric].unit") {{ METRIC_TEXT[metric].name }}
      p.muted.small.others(
        v-if="stats.summary.humanEvents || stats.summary.vehicleEvents || stats.summary.blankEvents"
      ) 另外：人 {{ stats.summary.humanEvents }} 個事件、車輛 {{ stats.summary.vehicleEvents }} 個、空拍 {{ stats.summary.blankEvents }} 個（不列入物種統計）。
      h3 物種
      .scroll(v-if="stats.species.length")
        table.species
          thead
            tr
              th 物種
              th.num(title="同一布設同一物種，間隔不超過設定時間的紀錄只算一次") 獨立偵測
              th.num(:title="METRIC_TEXT[metric].unit") {{ METRIC_TEXT[metric].short }}
              th.bar
              th.num(title="事件是 60 秒內的檔案分組，同一隻動物停留久一點就會有很多個") 事件
              th.num(title="事件上記錄的數量加總；沒填數量的事件以 1 計，所以是最少的估計") 個體數
              th.num 出現的布設
              th 首次／最近
          tbody
            tr(
              v-for="s in stats.species"
              :key="key(s)"
              :class="{ on: picked === key(s) }"
              tabindex="0"
              :aria-pressed="picked === key(s)"
              :title="'點一下在下方看這個物種的活動時段'"
              @click="picked = picked === key(s) ? null : key(s)"
              @keydown.enter="picked = picked === key(s) ? null : key(s)"
            )
              td
                | {{ s.name }} 
                span.alien-tag(v-if="s.alien" title="外來種") 外來種
                .sci(v-if="s.scientificName") {{ s.scientificName }}
              td.num {{ s.detections }}
              td.num {{ num(idx(s.detections, stats.summary.cameraDays)) }}
              td.bar(aria-hidden="true")
                span.meter
                  span.fill(:style="{ width: maxRai ? `${((idx(s.detections, stats.summary.cameraDays) ?? 0) / maxRai) * 100}%` : '0%' }")
              td.num {{ s.events }}
              td.num {{ s.individuals }}
              td.num {{ s.deployments }}
              td.small.nw {{ when(s.firstSeen) }} ～ {{ when(s.lastSeen) }}
      p.muted(v-else) 這個條件下還沒有已標記的動物紀錄。
      p.muted.pick-note(v-if="stats.species.length" role="status") {{ chosen ? `已選「${chosen.name}」：只有下方的「活動時段」改成這個物種；上方表格、物種與布設長條圖、摘要數字仍是全部物種。再點一次該列取消。` : "點物種表的一列，可以只看那個物種的活動時段（只影響「活動時段」圖，其他數字不變）。" }}
      .charts.wide
        SpeciesBars(:species="stats.species" :camera-days="stats.summary.cameraDays" :metric="metric")
        DeploymentBars(:deployments="stats.deployments" :metric="metric")
        TrendChart(:trend="stats.trend" :metric="metric")
        ActivityHeatmap(:species="stats.species")
        AccumulationChart(:points="stats.accumulation")
        EffortTimeline(:deployments="stats.deployments")
      .charts
        BarChart(
          :title="chosen ? `活動時段：${chosen.name}` : '活動時段：全部物種'"
          unit="獨立偵測"
          label-header="時段（當地時間）"
          :bars="hourlyBars"
          :edge-ticks="HOUR_EDGE_TICKS"
        )
        BarChart(title="每月獨立偵測" unit="獨立偵測" label-header="月份" :bars="monthlyBars")
      p.muted.small 活動時段用各布設自己的時區的當地時間；橫軸數字是該小時開始的時刻，每根長條是一整個小時（例如 03 到 04 之間那根是 03:00–03:59 的次數）。點上面的物種可以只看該物種，再點一次取消。
      h3 各布設
      .scroll
        table
          thead
            tr
              th 布設
              th.num 攝影日數
              th.num 檔案
              th.num 事件
              th.num 獨立偵測
              th.num {{ METRIC_TEXT[metric].short }}
              th.num 物種數
              th 最常出現
          tbody
            tr(v-for="d in stats.deployments" :key="d.id")
              td
                | {{ d.cameraName }}
                span.muted(v-if="d.locationName") · {{ d.locationName }}
              td.num {{ num(d.cameraDays) }}
              td.num {{ d.files }}
              td.num {{ d.events }}
              td.num {{ d.detections }}
              td.num {{ num(idx(d.detections, d.cameraDays)) }}
              td.num {{ d.speciesCount }}
              td.small {{ d.top.map((t) => `${t.name} ${t.detections}`).join("、") || "—" }}
      details.help
        summary 這些數字怎麼算？
        ul
          li
            strong 攝影日數
            | ：每個布設從開始到結束的天數加總（沒填結束時間就用最後一個檔案；還沒結束的布設算到今天）。有選日期時只算期間內的部分。
          li
            strong 獨立偵測
            | ：同一個布設、同一個物種的紀錄，彼此間隔不超過設定的分鐘數（預設 30 分鐘，生態調查常用）就當作同一次，只算一次。
          li
            strong 事件
            | 是 60 秒內的檔案分組，不等於偵測次數：一隻動物在鏡頭前待十分鐘會產生很多個事件，所以不用事件數計算豐度。
          li
            strong 相對豐度指數（RAI）
            | ：獨立偵測數 ÷ 攝影日數 × 100。它是比較用的指標，不是族群數量。
          li
            strong 出現指數（OI）
            | ：獨立偵測數 ÷ 相機工作小時 × 1000，林業署等台灣報告常用，慣例以 1 小時合併同一次偵測。這裡以獨立偵測計算，不另外加總個體數。
          li
            strong 物種累積曲線
            | ：依序加入相機點位，累積發現的物種數；以隨機排列 100 次的平均畫出，曲線趨平代表調查大致涵蓋了這個區域的物種。
          li
            strong 月別趨勢
            | ：每月的指數已除以當月的調查努力量，所以相機沒開的月份不會被誤認為動物變少。
          li 只計算標記為「動物」的紀錄；人、車輛、空拍、尚未分類不列入物種統計。
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  align-items: flex-end;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
  margin-bottom: 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
  min-width: 0;
  width: 190px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
}
label input[type="number"] {
  width: 7rem;
}
.banner {
  background: var(--suspect-bg);
  color: var(--suspect);
  padding: 10px 14px;
  border-radius: 8px;
  margin: 0 0 12px;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 10px;
  margin-bottom: 8px;
}
.tile {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
}
.tile .v {
  font-size: 1.6rem;
  font-weight: 600;
  line-height: 1.2;
}
.tile .l {
  color: var(--muted);
  font-size: 0.85rem;
}
.others {
  margin: 0 0 4px;
}
h3 {
  margin: 20px 0 8px;
  font-size: 1rem;
}
.scroll {
  overflow-x: auto;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
table {
  width: 100%;
  border-collapse: collapse;
  min-width: 640px;
}
th,
td {
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
}
tbody tr:last-child td {
  border-bottom: none;
}
th {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
  white-space: nowrap;
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.nw {
  white-space: nowrap;
}
.small {
  font-size: 0.85rem;
}
.alien-tag {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 999px;
  background: #f6e3ef;
  color: #a3306f;
  font-size: 0.7rem;
  font-weight: 600;
}
.sci {
  font-style: italic;
  color: var(--muted);
  font-size: 0.8rem;
}
.species tbody tr {
  cursor: pointer;
}
.species tbody tr:hover td,
.species tbody tr.on td {
  background: var(--corrected-bg);
}
.bar {
  width: 120px;
  padding-left: 0;
}
.meter {
  display: block;
  height: 8px;
  border-radius: 4px;
  background: var(--line);
  overflow: hidden;
}
.fill {
  display: block;
  height: 100%;
  background: var(--chart);
  border-radius: 4px;
}
.charts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr));
  gap: 14px;
  margin-top: 18px;
}
.charts > * {
  min-width: 0;
}
.charts.wide {
  grid-template-columns: 1fr;
}
.help {
  margin-top: 18px;
  color: var(--muted);
}
.help ul {
  margin: 8px 0 0;
  padding-left: 1.2rem;
  max-width: 80ch;
}
.help li {
  margin-bottom: 4px;
}
.err {
  color: var(--danger);
}
</style>
