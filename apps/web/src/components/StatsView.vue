<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { ApiError, api, type DeploymentSummary, type ProjectStats } from "../api";
import { hourLabel, monthLabel } from "../charts";
import { formatInstant } from "../format";
import BarChart from "./BarChart.vue";

const props = defineProps<{ projectId: string; deployments: DeploymentSummary[] }>();

const f = reactive({ from: "", to: "", deployment: "", gap: 30 });
const stats = ref<ProjectStats | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const picked = ref<string | null>(null); // species row shown in the activity chart; null = all together
let ticket = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const dateProblem = computed(() => (f.from && f.to && f.from > f.to ? "起始日期不能晚於結束日期" : null));
const gapOk = computed(() => Number.isInteger(f.gap) && f.gap >= 1 && f.gap <= 1440);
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
  (chosen.value?.hourly ?? stats.value?.hourly ?? new Array<number>(24).fill(0)).map((v, h) => ({ label: `${hourLabel(h)}:00`, value: v })),
);
const monthlyBars = computed(() => (stats.value?.monthly ?? []).map((m) => ({ label: monthLabel(m.month), value: m.detections })));
const maxRai = computed(() => Math.max(0, ...(stats.value?.species.map((s) => s.rai ?? 0) ?? [])));

const num = (n: number | null, digits = 1) => (n === null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits }));
const when = (iso: string) => formatInstant(iso, props.deployments.find((d) => d.id === f.deployment)?.timezone ?? props.deployments[0]?.timezone ?? "UTC").slice(0, 10);
const clear = () => Object.assign(f, { from: "", to: "", deployment: "", gap: 30 });
const filtered = computed(() => f.from !== "" || f.to !== "" || f.deployment !== "" || f.gap !== 30);
</script>

<template>
  <div>
    <form class="filters" aria-label="統計條件" @submit.prevent="load">
      <label>
        從
        <input v-model="f.from" type="date" :max="f.to || undefined" />
      </label>
      <label>
        到
        <input v-model="f.to" type="date" :min="f.from || undefined" />
      </label>
      <label>
        布設
        <select v-model="f.deployment">
          <option value="">全部</option>
          <option v-for="d in deployments" :key="d.id" :value="d.id">{{ label(d) }}</option>
        </select>
      </label>
      <label title="同一個布設、同一個物種的紀錄，彼此間隔在這段時間內就算同一次偵測">
        獨立偵測間隔（分鐘）
        <input v-model.number="f.gap" type="number" min="1" max="1440" step="1" required />
      </label>
      <button type="button" class="link" :disabled="!filtered" @click="clear">還原預設</button>
    </form>
    <p v-if="dateProblem" class="err" role="alert">{{ dateProblem }}</p>
    <p v-if="!gapOk" class="err" role="alert">間隔請填 1 到 1440 分鐘</p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="loading && !stats" class="muted">計算中…</p>

    <template v-if="stats">
      <p v-if="stats.summary.untaggedEvents" class="banner" role="status">
        還有 {{ stats.summary.untaggedEvents }} 個事件沒有標記，統計只算已標記為動物的紀錄；標記完成後數字才完整。
      </p>

      <section class="tiles" aria-label="摘要">
        <div class="tile"><span class="v">{{ stats.summary.deployments }}</span><span class="l">布設</span></div>
        <div class="tile"><span class="v">{{ num(stats.summary.cameraDays) }}</span><span class="l" title="每台相機放出去的天數加總">攝影日數</span></div>
        <div class="tile"><span class="v">{{ stats.summary.files.toLocaleString("en-US") }}</span><span class="l">檔案</span></div>
        <div class="tile"><span class="v">{{ stats.summary.detections.toLocaleString("en-US") }}</span><span class="l" title="同一布設同一物種，間隔不超過設定時間的紀錄只算一次">獨立偵測</span></div>
        <div class="tile"><span class="v">{{ stats.summary.speciesCount }}</span><span class="l">物種</span></div>
        <div class="tile"><span class="v">{{ num(stats.summary.rai) }}</span><span class="l" title="每 100 個攝影日的獨立偵測數">相對豐度指數</span></div>
      </section>

      <p v-if="stats.summary.humanEvents || stats.summary.vehicleEvents || stats.summary.blankEvents" class="muted small others">
        另外：人 {{ stats.summary.humanEvents }} 個事件、車輛 {{ stats.summary.vehicleEvents }} 個、空拍 {{ stats.summary.blankEvents }} 個（不列入物種統計）。
      </p>

      <h3>物種</h3>
      <div v-if="stats.species.length" class="scroll">
        <table class="species">
          <thead>
            <tr>
              <th>物種</th>
              <th class="num" title="同一布設同一物種，間隔不超過設定時間的紀錄只算一次">獨立偵測</th>
              <th class="num" title="每 100 個攝影日的獨立偵測數">相對豐度</th>
              <th class="bar"></th>
              <th class="num" title="事件是 60 秒內的檔案分組，同一隻動物停留久一點就會有很多個">事件</th>
              <th class="num" title="事件上記錄的數量加總；沒填數量的事件以 1 計，所以是最少的估計">個體數</th>
              <th class="num">出現的布設</th>
              <th>首次／最近</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="s in stats.species"
              :key="key(s)"
              :class="{ on: picked === key(s) }"
              tabindex="0"
              :aria-pressed="picked === key(s)"
              :title="'點一下在下方看這個物種的活動時段'"
              @click="picked = picked === key(s) ? null : key(s)"
              @keydown.enter="picked = picked === key(s) ? null : key(s)"
            >
              <td>
                {{ s.name }}
                <div v-if="s.scientificName" class="sci">{{ s.scientificName }}</div>
              </td>
              <td class="num">{{ s.detections }}</td>
              <td class="num">{{ num(s.rai) }}</td>
              <td class="bar" aria-hidden="true">
                <span class="meter"><span class="fill" :style="{ width: maxRai ? `${((s.rai ?? 0) / maxRai) * 100}%` : '0%' }" /></span>
              </td>
              <td class="num">{{ s.events }}</td>
              <td class="num">{{ s.individuals }}</td>
              <td class="num">{{ s.deployments }}</td>
              <td class="small nw">{{ when(s.firstSeen) }} ～ {{ when(s.lastSeen) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="muted">這個條件下還沒有已標記的動物紀錄。</p>

      <div class="charts">
        <BarChart
          :title="chosen ? `活動時段：${chosen.name}` : '活動時段：全部物種'"
          unit="獨立偵測"
          label-header="時段（當地時間）"
          :bars="hourlyBars"
          :label-every="3"
        />
        <BarChart title="每月獨立偵測" unit="獨立偵測" label-header="月份" :bars="monthlyBars" />
      </div>
      <p class="muted small">活動時段用各布設自己的時區的當地時間。點上面的物種可以只看該物種，再點一次取消。</p>

      <h3>各布設</h3>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>布設</th>
              <th class="num">攝影日數</th>
              <th class="num">檔案</th>
              <th class="num">事件</th>
              <th class="num">獨立偵測</th>
              <th class="num">相對豐度</th>
              <th class="num">物種數</th>
              <th>最常出現</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in stats.deployments" :key="d.id">
              <td>{{ d.cameraName }}<span v-if="d.locationName" class="muted"> · {{ d.locationName }}</span></td>
              <td class="num">{{ num(d.cameraDays) }}</td>
              <td class="num">{{ d.files }}</td>
              <td class="num">{{ d.events }}</td>
              <td class="num">{{ d.detections }}</td>
              <td class="num">{{ num(d.rai) }}</td>
              <td class="num">{{ d.speciesCount }}</td>
              <td class="small">{{ d.top.map((t) => `${t.name} ${t.detections}`).join("、") || "—" }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <details class="help">
        <summary>這些數字怎麼算？</summary>
        <ul>
          <li><strong>攝影日數</strong>：每個布設從開始到結束的天數加總（沒填結束時間就用最後一個檔案；還沒結束的布設算到今天）。有選日期時只算期間內的部分。</li>
          <li><strong>獨立偵測</strong>：同一個布設、同一個物種的紀錄，彼此間隔不超過設定的分鐘數（預設 30 分鐘，生態調查常用）就當作同一次，只算一次。</li>
          <li><strong>事件</strong>是 60 秒內的檔案分組，不等於偵測次數：一隻動物在鏡頭前待十分鐘會產生很多個事件，所以不用事件數計算豐度。</li>
          <li><strong>相對豐度指數（RAI）</strong>：獨立偵測數 ÷ 攝影日數 × 100。它是比較用的指標，不是族群數量。</li>
          <li>只計算標記為「動物」的紀錄；人、車輛、空拍、尚未分類不列入物種統計。</li>
        </ul>
      </details>
    </template>
  </div>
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
  background: #2a78d6;
  border-radius: 4px;
}
@media (prefers-color-scheme: dark) {
  .fill {
    background: #3987e5;
  }
}
.charts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: 14px;
  margin-top: 18px;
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
