<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { ApiError, api, type DeploymentSummary, type ProjectBatch, type SearchFilters, type SearchItem, type Species } from "@/api";
import { batchTitle } from "@/lib/batches";
import StarRating from "@/components/shared/StarRating.vue";
import { OBS_TYPE_LABEL, STATUS_LABEL, describeObservation, formatDuration, formatInstant } from "@/lib/format";

const props = defineProps<{ projectId: string; deployments: DeploymentSummary[]; batches: ProjectBatch[]; species: Species[] }>();
const showFilters = ref(!window.matchMedia("(max-width: 600px)").matches); // narrow screens start folded; the toggle is hidden on wide ones
const emit = defineEmits<{ play: [item: SearchItem] }>();

const PAGE = 48;
interface Form {
  camera: string; deployment: string; batch: string; from: string; to: string; species: string;
  type: string; tagged: string; status: string; q: string; minRating: string; order: string;
}
const blank = (): Form => ({
  camera: "",
  deployment: "",
  batch: "",
  from: "",
  to: "",
  species: "",
  type: "",
  tagged: "",
  status: "",
  q: "",
  minRating: "",
  order: "desc",
});
const f = reactive(blank());

const items = ref<SearchItem[]>([]);
const total = ref(0);
const loading = ref(false);
const error = ref<string | null>(null);
let ticket = 0; // a slow answer to an old filter must not overwrite a newer one

const cameras = computed(() => {
  const seen = new Map<string, string>();
  for (const d of props.deployments) seen.set(d.cameraId, d.cameraName);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
});
const deploymentChoices = computed(() => props.deployments.filter((d) => !f.camera || d.cameraId === f.camera));
// Batches of the chosen camera / deployment (all of them when neither is chosen).
const batchChoices = computed(() =>
  props.batches.filter((b) => (!f.camera || b.cameraId === f.camera) && (!f.deployment || b.deploymentId === f.deployment)),
);
const label = (d: DeploymentSummary) => `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`;

const active = computed(() => Object.entries(f).filter(([k, v]) => v !== "" && !(k === "order" && v === "desc")).length);
const dateProblem = computed(() => (f.from && f.to && f.from > f.to ? "起始日期不能晚於結束日期" : null));

async function load(append: boolean) {
  if (dateProblem.value) return;
  const mine = ++ticket;
  loading.value = true;
  error.value = null;
  try {
    const r = await api.searchMedia(props.projectId, { ...f } as SearchFilters, append ? items.value.length : 0, PAGE);
    if (mine !== ticket) return;
    items.value = append ? [...items.value, ...r.items] : r.items;
    total.value = r.total;
  } catch (e) {
    if (mine !== ticket) return;
    if (!(e instanceof ApiError && e.status === 401)) error.value = (e as Error).message; // 401 is handled app-wide
  } finally {
    if (mine === ticket) loading.value = false;
  }
}

// Typing in the name box waits for a pause; every other control searches at once.
let timer: ReturnType<typeof setTimeout> | undefined;
let lastQ = "";
watch(
  () => ({ ...f }),
  (now) => {
    const typing = now.q !== lastQ;
    lastQ = now.q;
    clearTimeout(timer);
    timer = setTimeout(() => void load(false), typing ? 300 : 0);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  ticket++; // drop any answer still in flight
});

// A camera or deployment change can leave the chosen batch outside the new choice.
watch(
  () => [f.camera, f.deployment],
  () => {
    if (f.batch && !batchChoices.value.some((b) => b.id === f.batch)) f.batch = "";
  },
);

// A camera change can leave the chosen deployment pointing at a different camera.
watch(
  () => f.camera,
  (cam) => {
    if (f.deployment && cam && !props.deployments.some((d) => d.id === f.deployment && d.cameraId === cam)) f.deployment = "";
  },
);

const clear = () => Object.assign(f, blank());
const chips = (i: SearchItem) =>
  i.observations.map((o) => describeObservation({ type: o.type, speciesName: o.speciesName, count: o.count, lifeStage: null, sex: null }));
</script>

<template lang="pug">
  div
    //- narrow screens: the 12 conditions fold away so the results are not pushed off the screen
    button.filters-toggle(type="button" :aria-expanded="showFilters" aria-controls="search-filters" @click="showFilters = !showFilters") {{ showFilters ? "收起搜尋條件" : "展開搜尋條件" }}{{ active ? `（已套用 ${active} 項）` : "" }}
    form#search-filters.filters(:class="{ folded: !showFilters }" aria-label="搜尋條件" @submit.prevent="load(false)")
      label
        | 檔名或備註 
        input(v-model="f.q" type="search" maxlength="100" placeholder="例如 IMG_0022、清晰")
      label
        | 星等 
        select(v-model="f.minRating")
          option(value="") 全部
          option(v-for="n in 3" :key="n" :value="String(n)") {{ n === 3 ? "3 星" : `${n} 星以上` }}
      label
        | 相機 
        select(v-model="f.camera")
          option(value="") 全部
          option(v-for="c in cameras" :key="c.id" :value="c.id") {{ c.name }}
      label
        | 布設 
        select(v-model="f.deployment")
          option(value="") 全部
          option(v-for="d in deploymentChoices" :key="d.id" :value="d.id") {{ label(d) }}
      label
        | 批次 
        select(v-model="f.batch")
          option(value="") 全部
          option(v-for="b in batchChoices" :key="b.id" :value="b.id") {{ b.cameraName }} · {{ batchTitle(b) }}
      label
        | 從 
        input(v-model="f.from" type="date" :max="f.to || undefined")
      label
        | 到 
        input(v-model="f.to" type="date" :min="f.from || undefined")
      label
        | 物種 
        select(v-model="f.species")
          option(value="") 全部
          option(v-for="s in species" :key="s.id" :value="s.id") {{ s.commonName }}
      label
        | 類型 
        select(v-model="f.type")
          option(value="") 全部
          option(v-for="(name, key) in OBS_TYPE_LABEL" :key="key" :value="key") {{ name }}
      label
        | 標記 
        select(v-model="f.tagged")
          option(value="") 全部
          option(value="untagged") 未標記
          option(value="tagged") 已標記
      label
        | 時間狀態 
        select(v-model="f.status")
          option(value="") 全部
          option(v-for="(name, key) in STATUS_LABEL" :key="key" :value="key") {{ name }}
      label
        | 排序 
        select(v-model="f.order")
          option(value="desc") 新到舊
          option(value="asc") 舊到新
      button.link.clear(type="button" :disabled="!active" @click="clear") 清除篩選{{ active ? `（${active}）` : "" }}
    p.err(v-if="dateProblem" role="alert") {{ dateProblem }}
    p.err(v-if="error" role="alert") {{ error }}
    p.count(role="status")
      template(v-if="loading && !items.length") 搜尋中…
      template(v-else)
        | 全專案 · {{ active ? "符合條件" : "共" }} {{ total }} 個檔案
        span(v-if="total > items.length") （已顯示 {{ items.length }}）
        span.muted(v-if="active") · 已套用 {{ active }} 項條件
    ul.search__grid(v-if="items.length")
      li(v-for="i in items" :key="i.id")
        button.thumb(:aria-label="`播放 ${i.originalFilename}`" @click="emit('play', i)")
          img(v-if="i.hasThumb" :src="api.thumbUrl(i.id)" :alt="i.originalFilename" loading="lazy")
          span.ph(v-else) {{ i.status === "FAILED" ? "處理失敗" : "處理中…" }}
          span.dur(v-if="i.durationSec") {{ formatDuration(i.durationSec) }}
          span.flag(v-if="i.timeStatus !== 'OK'" :class="i.timeStatus") {{ STATUS_LABEL[i.timeStatus] }}
        .meta
          .when.mono {{ formatInstant(i.takenAt, i.timezone) }}
          .muted.small
            | {{ i.cameraName }}
            template(v-if="i.locationName") · {{ i.locationName }}
          .muted.small.name {{ i.originalFilename }}
          .rate(v-if="i.rating")
            StarRating(:model-value="i.rating" readonly)
          .note.small(v-if="i.note" :title="i.note") {{ i.note }}
          .chips
            span.chip(v-for="(c, n) in chips(i)" :key="n" :class="i.observations[n]?.type") {{ c }}
            span.chip.none(v-if="!i.observations.length") 未標記
    p.empty.muted(v-else-if="!loading && !error")
      | 沒有符合的檔案。
      button.link(v-if="active" @click="clear") 清除篩選
    .more(v-if="items.length && items.length < total")
      button(:disabled="loading" @click="load(true)") {{ loading ? "載入中…" : `載入更多（還有 ${total - items.length} 個）` }}
</template>

<style scoped>
.filters-toggle {
  display: none;
  width: 100%;
  margin-bottom: 8px;
  text-align: left;
}
@media (max-width: 600px) {
  .filters-toggle {
    display: block;
  }
  .filters.folded {
    display: none;
  }
}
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
  min-width: 0;
}
label input,
label select {
  max-width: 11rem;
}
.clear {
  align-self: center;
}
.count {
  margin: 0 0 10px;
  color: var(--muted);
}
.search__grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 14px;
}
.search__grid > li {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.thumb {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  padding: 0;
  border: none;
  border-radius: 0;
  background: #000;
  line-height: 0;
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.ph {
  display: grid;
  place-items: center;
  height: 100%;
  font-size: 0.8rem;
  color: var(--muted);
  line-height: 1.2;
}
.dur {
  position: absolute;
  right: 6px;
  bottom: 6px;
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  font-size: 0.75rem;
  line-height: 1.3;
  padding: 1px 6px;
  border-radius: 4px;
}
.flag {
  position: absolute;
  left: 6px;
  top: 6px;
  font-size: 0.75rem;
  line-height: 1.3;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--suspect-bg);
  color: var(--suspect);
}
.flag.CORRECTED {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.meta {
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.small {
  font-size: 0.8rem;
}
.name {
  word-break: break-all;
}
.note {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;
}
.chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.8rem;
  background: var(--ok-bg);
  color: var(--ok);
  font-weight: 600;
}
.chip.blank,
.chip.human,
.chip.vehicle,
.chip.unknown,
.chip.unclassified {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.chip.none {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.more {
  text-align: center;
  margin: 16px 0;
}
.empty {
  text-align: center;
  padding: 28px;
}
.err {
  color: var(--danger);
}
</style>
