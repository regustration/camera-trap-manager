<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from "vue";
import { remember, restore } from "@/lib/viewMemory";
import { ApiError, api, type DeploymentSummary, type EventCard as EventCardData, type EventCardFile, type PlayableMedia, type ProjectBatch, type SearchFilters, type SearchItem, type Species } from "@/api";
import EventCard from "./EventCard.vue";
import EventPreview from "./EventPreview.vue";
import SegmentedChoice from "@/components/shared/SegmentedChoice.vue";
import { NSelect } from "naive-ui";
import DateField from "@/components/shared/DateField.vue";
import { dayModel, dayUnfinished } from "@/lib/dateModel";
import type { DateFieldState } from "@/lib/dates";
import { batchTitle } from "@/lib/batches";
import StarRating from "@/components/shared/StarRating.vue";
import { OBS_TYPE_LABEL, STATUS_LABEL, formatDuration, formatInstant, summarizeObservations } from "@/lib/format";

const props = defineProps<{ projectId: string; deployments: DeploymentSummary[]; batches: ProjectBatch[]; species: Species[]; canTag?: boolean; scope?: { deployment: string; batch: string; mode: Mode; status?: string } | null }>();
const showFilters = ref(!window.matchMedia("(max-width: 600px)").matches); // narrow screens start folded; the toggle is hidden on wide ones
const emit = defineEmits<{ play: [item: PlayableMedia]; "tag-event": [card: EventCardData]; "open-files": [deploymentId: string, batchId: string, filter?: string] }>();

// Files or events: same filters, same scope (all deployments, one deployment, one batch). Switching keeps them.
type Mode = "files" | "events";
const mode = ref<Mode>("files");
const legacyTable = ref(props.scope?.status !== undefined);
const MODES = [
  { value: "files", label: "檔案" },
  { value: "events", label: "以事件顯示" },
];
const cards = ref<EventCardData[]>([]);
const previewing = ref<EventCardData | null>(null);
const previewFilters = ref<SearchFilters>({} as SearchFilters); // the filters the card was found with: its hits stay marked
let previewTrigger: HTMLElement | null = null;
function openPreview(card: EventCardData, trigger: HTMLElement) {
  previewTrigger = trigger;
  previewFilters.value = { ...f } as SearchFilters;
  previewing.value = card;
}
function closePreview() {
  previewing.value = null;
  const t = previewTrigger;
  previewTrigger = null;
  setTimeout(() => t?.focus(), 0); // after the layer has gone
}
/**
 * Going to the tagging page unmounts this page. What was on screen is kept (how many cards were loaded, which one was
 * opened, where the page was scrolled) so 退出 or the browser's back button comes back to the same card, not to the first 48.
 */
interface Position { f: Record<string, string>; mode: Mode; loaded: number; id: string; index: number; scroll: number }
const POS = `ctm.media.position.${props.projectId}`;
const root = ref<HTMLElement | null>(null);
// the page scrolls either inside <main> (wide layout) or the window: use whichever one actually has room to scroll
const scroller = () => {
  const m = root.value?.closest("main");
  return m && m.scrollHeight > m.clientHeight + 1 ? m : document.scrollingElement;
};
function tagEvent(card: EventCardData) {
  remember(POS, { f: { ...f }, mode: mode.value, loaded: cards.value.length, id: card.id, index: cards.value.findIndex((c) => c.id === card.id), scroll: scroller()?.scrollTop ?? 0 } satisfies Position);
  emit("tag-event", card);
}
function rememberCurrentPosition() {
  const rows = mode.value === "events" ? cards.value : items.value;
  const attribute = mode.value === "events" ? "data-card" : "data-file";
  const viewport = scroller();
  const top = viewport instanceof HTMLElement && viewport !== document.scrollingElement ? viewport.getBoundingClientRect().top : 0;
  const visible = [...(root.value?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? [])].find((el) => el.getBoundingClientRect().bottom > top);
  const id = visible?.getAttribute(attribute) ?? rows[0]?.id ?? "";
  remember(POS, { f: { ...f }, mode: mode.value, loaded: rows.length, id, index: rows.findIndex((r) => r.id === id), scroll: viewport?.scrollTop ?? 0 } satisfies Position);
}
defineExpose({ rememberCurrentPosition });
const tagFromPreview = (card: EventCardData) => {
  closePreview();
  tagEvent(card);
};
let pendingPosition: Position | null = restore<Position>(POS) ?? null;
const placeNote = ref<string | null>(null);
const shown = computed(() => (mode.value === "files" ? items.value.length : cards.value.length));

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
// Coming back from the tagging page (or a reload) finds the same filters and mode: kept per project for this tab.
const MEMORY = `ctm.media.${props.projectId}`;
try {
  const saved = JSON.parse(sessionStorage.getItem(MEMORY) ?? "null") as { f?: Partial<Form>; mode?: string } | null;
  if (saved?.f) for (const k of Object.keys(blank()) as Array<keyof Form>) if (typeof saved.f[k] === "string") f[k] = saved.f[k]!;
  if (saved?.mode === "events") mode.value = "events";
  if (pendingPosition) {
    for (const k of Object.keys(blank()) as Array<keyof Form>) if (typeof pendingPosition.f[k] === "string") f[k] = pendingPosition.f[k]!;
    mode.value = pendingPosition.mode;
  }
  // an explicit scope (sent from another page) wins over what was remembered; a deployment that is gone is dropped
  if (props.scope && props.deployments.some((d) => d.id === props.scope!.deployment)) {
    f.deployment = props.scope.deployment;
    f.camera = "";
    f.batch = props.batches.some((b) => b.id === props.scope!.batch && b.deploymentId === f.deployment) ? props.scope.batch : "";
    if (props.scope.status !== undefined) {
      Object.assign(f, blank(), { deployment: f.deployment, batch: f.batch, status: props.scope.status });
    }
    mode.value = props.scope.mode;
  }
} catch {
  /* a damaged note is ignored */
}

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
const tableCompatible = computed(() => !!f.deployment && !f.camera && !f.from && !f.to && !f.species && !f.type && !f.tagged && !f.q && !f.minRating && f.order === "desc");
function changeMode(next: string) {
  if (next === "files" && legacyTable.value && tableCompatible.value) {
    emit("open-files", f.deployment, f.batch, f.status || "ALL");
    return;
  }
  mode.value = next as Mode;
}
const fromModel = dayModel(() => f.from, (v) => (f.from = v));
const toModel = dayModel(() => f.to, (v) => (f.to = v));
const fromState = ref<DateFieldState>("empty");
const toState = ref<DateFieldState>("empty");
// a half typed or impossible day (2/31) is not searched as "no limit": the search waits until it is a whole day
const dateProblem = computed(() =>
  dayUnfinished(fromState.value) || dayUnfinished(toState.value) ? "日期還沒填完，或這一天不存在" : f.from && f.to && f.from > f.to ? "起始日期不能晚於結束日期" : null,
);

async function load(append: boolean) {
  if (dateProblem.value) return;
  const mine = ++ticket;
  loading.value = true;
  error.value = null;
  try {
    if (mode.value === "events") {
      const r = await api.eventCards(props.projectId, { ...f } as SearchFilters, append ? cards.value.length : 0, PAGE);
      if (mine !== ticket) return;
      cards.value = append ? [...cards.value, ...r.items] : r.items;
      total.value = r.total;
    } else {
      const r = await api.searchMedia(props.projectId, { ...f } as SearchFilters, append ? items.value.length : 0, PAGE);
      if (mine !== ticket) return;
      items.value = append ? [...items.value, ...r.items] : r.items;
      total.value = r.total;
    }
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
  () => ({ ...f, mode: mode.value, dateProblem: dateProblem.value }),
  (now) => {
    const typing = now.q !== lastQ;
    lastQ = now.q;
    clearTimeout(timer);
    ticket++;
    if (now.dateProblem) {
      loading.value = false;
      items.value = [];
      cards.value = [];
      total.value = 0;
      return;
    }
    try {
      sessionStorage.setItem(MEMORY, JSON.stringify({ f: { ...f }, mode: mode.value }));
    } catch {
      /* storage full or blocked: nothing to remember */
    }
    timer = setTimeout(() => void (pendingPosition ? loadBack() : load(false)), typing ? 300 : 0);
  },
  { immediate: true },
);

/** Load again up to what was on screen (fresh data, same filters), then put the focus back on the card that was opened. */
async function loadBack() {
  const want = pendingPosition!;
  pendingPosition = null;
  const scope = JSON.stringify({ ...f, mode: mode.value });
  const same = () => scope === JSON.stringify({ ...f, mode: mode.value }) && !dateProblem.value;
  await load(false);
  while (same() && shown.value < want.loaded && shown.value < total.value && !error.value) {
    const before = shown.value;
    await load(true);
    if (shown.value === before) break; // nothing more arrived (the filters changed under it)
  }
  if (!same()) return;
  await nextTick();
  const rows = mode.value === "events" ? cards.value : items.value;
  let target = rows.find((c) => c.id === want.id);
  if (!target && rows.length) {
    // it no longer matches (tagged while "only untagged" is on, or regrouped): say so and land beside it
    target = rows[Math.min(Math.max(want.index, 0), rows.length - 1)];
    placeNote.value = "剛才開啟的項目已不在目前的結果裡，已定位到相鄰的項目。";
  }
  if (!target) return;
  const el = root.value?.querySelector<HTMLElement>(mode.value === "events" ? `[data-card="${target.id}"] .ecard__thumb` : `[data-file="${target.id}"] .thumb`);
  if (target.id === want.id && scroller()) scroller()!.scrollTop = want.scroll;
  el?.scrollIntoView({ block: "nearest" });
  el?.focus({ preventScroll: true });
}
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

// The filters as Naive UI select options; "" is "no limit" for every one of them.
const ALL = { label: "全部", value: "" };
const ratingOptions = [ALL, ...[1, 2, 3].map((n) => ({ label: n === 3 ? "3 星" : `${n} 星以上`, value: String(n) }))];
const cameraOptions = computed(() => [ALL, ...cameras.value.map((c) => ({ label: c.name, value: c.id }))]);
const deploymentOptions = computed(() => [ALL, ...deploymentChoices.value.map((d) => ({ label: label(d), value: d.id }))]);
const batchOptions = computed(() => [ALL, ...batchChoices.value.map((b) => ({ label: `${b.cameraName} · ${batchTitle(b)}`, value: b.id }))]);
const speciesOptions = computed(() => [ALL, ...props.species.map((sp) => ({ label: sp.commonName, value: sp.id }))]);
const typeOptions = [ALL, ...Object.entries(OBS_TYPE_LABEL).map(([value, label]) => ({ label, value }))];
const taggedOptions = [ALL, { label: "未標記", value: "untagged" }, { label: "已標記", value: "tagged" }];
const statusOptions = [ALL, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ label, value })), { label: "相機名稱不符", value: "NAME_MISMATCH" }];
const orderOptions = [{ label: "新到舊", value: "desc" }, { label: "舊到新", value: "asc" }];
const clear = () => Object.assign(f, blank());
/** Which of the three scopes the filters describe. */
const scopeText = computed(() => {
  if (f.batch) return "單一批次";
  if (f.deployment) return "單一佈設全部批次";
  return "全專案";
});
/** One chip per species, with the animals of all its records added up. */
const chips = (i: SearchItem) => summarizeObservations(i.observations);
</script>

<template lang="pug">
  div(ref="root")
    //- narrow screens: the 12 conditions fold away so the results are not pushed off the screen
    button.filters-toggle(type="button" :aria-expanded="showFilters" aria-controls="search-filters" @click="showFilters = !showFilters") {{ showFilters ? "收起搜尋條件" : "展開搜尋條件" }}{{ active ? `（已套用 ${active} 項）` : "" }}
    .modebar
      SegmentedChoice(:model-value="mode" @update:model-value="changeMode" label="顯示方式" name="search-mode" :options="MODES")
    form#search-filters.filters(:class="{ folded: !showFilters }" aria-label="搜尋條件" @submit.prevent="load(false)")
      label
        | 檔名或備註 
        input(v-model="f.q" type="search" maxlength="100" placeholder="例如 IMG_0022、清晰")
      .field
        span.field__label 星等
        NSelect(v-model:value="f.minRating" :options="ratingOptions" aria-label="星等")
      .field
        span.field__label 相機
        NSelect(v-model:value="f.camera" :options="cameraOptions" aria-label="相機")
      .field
        span.field__label 布設
        NSelect(v-model:value="f.deployment" :options="deploymentOptions" aria-label="布設")
      .field
        span.field__label 批次
        NSelect(v-model:value="f.batch" :options="batchOptions" aria-label="批次")
      .field
        span.field__label 從
        DateField(v-model="fromModel" label="從" :invalid="!!dateProblem" @state="fromState = $event")
      .field
        span.field__label 到
        DateField(v-model="toModel" label="到" :invalid="!!dateProblem" @state="toState = $event")
      .field
        span.field__label 物種
        NSelect(v-model:value="f.species" :options="speciesOptions" aria-label="物種")
      .field
        span.field__label 類型
        NSelect(v-model:value="f.type" :options="typeOptions" aria-label="類型")
      .field
        span.field__label 標記
        NSelect(v-model:value="f.tagged" :options="taggedOptions" aria-label="標記")
      .field
        span.field__label 時間狀態
        NSelect(v-model:value="f.status" :options="statusOptions" aria-label="時間狀態")
      .field
        span.field__label 排序
        NSelect(v-model:value="f.order" :options="orderOptions" aria-label="排序")
      button.link.clear(type="button" :disabled="!active" @click="clear") 清除篩選{{ active ? `（${active}）` : "" }}
    //- time correction needs exactly one deployment: with one chosen, the files page of that deployment is one click away
    .correct-bar(v-if="f.deployment && canTag")
      button(type="button" @click="emit('open-files', f.deployment, f.batch, f.status || 'ALL')") 校時與檔案檢查
      span.muted 時間校正一次處理一個布設，會先列出影響的批次。
      span.muted(v-if="!tableCompatible") 校時頁以佈設、批次和時間狀態為範圍，其他搜尋條件暫不套用。
    p.muted.correct-hint(v-else-if="canTag") 要校時請先選一個布設。
    p.err(v-if="dateProblem" role="alert") {{ dateProblem }}
    p.err(v-if="error" role="alert") {{ error }}
    p.muted(v-if="placeNote" role="status") {{ placeNote }}
    p.count(role="status")
      template(v-if="loading && !shown") 搜尋中…
      template(v-else)
        | {{ scopeText }} · {{ active ? "符合條件" : "共" }} {{ total }} {{ mode === "events" ? "個事件" : "個檔案" }}
        span(v-if="total > shown") （已顯示 {{ shown }}）
        span.muted(v-if="active") · 已套用 {{ active }} 項條件
    ul.search__grid(v-if="mode === 'files' && items.length")
      li(v-for="i in items" :key="i.id" :data-file="i.id")
        button.thumb(:aria-label="`播放 ${i.originalFilename}${i.rating ? `，${i.rating} 顆星` : ''}`" @click="emit('play', i)")
          img(v-if="i.hasThumb" :src="api.thumbUrl(i.id)" :alt="i.originalFilename" loading="lazy")
          span.ph(v-else) {{ i.status === "FAILED" ? "處理失敗" : "處理中…" }}
          span.rate(v-if="i.rating")
            StarRating(:model-value="i.rating" readonly)
          span.dur(v-if="i.durationSec") {{ formatDuration(i.durationSec) }}
          span.flag(v-if="i.timeStatus !== 'OK'" :class="i.timeStatus") {{ STATUS_LABEL[i.timeStatus] }}
        .meta
          .when.mono {{ formatInstant(i.takenAt, i.timezone) }}
          .muted.small
            | {{ i.cameraName }}
            template(v-if="i.locationName") · {{ i.locationName }}
          .muted.small.name {{ i.originalFilename }}
          .note.small(v-if="i.note" :title="i.note") {{ i.note }}
          .chips
            span.chip(v-for="c in chips(i)" :key="c.key" :class="c.type") {{ c.label }}
            span.chip.none(v-if="!i.observations.length") 未標記
    ul.search__grid(v-else-if="mode === 'events' && cards.length" aria-label="事件")
      li.ev(v-for="c in cards" :key="c.id" :data-card="c.id")
        EventCard(:card="c" :can-tag="!!canTag" @preview="openPreview" @tag="tagEvent")
    p.empty.muted(v-else-if="!loading && !error")
      | {{ mode === "events" ? "沒有符合的事件。" : "沒有符合的檔案。" }}
      button.link(v-if="active" @click="clear") 清除篩選
    .more(v-if="shown && shown < total")
      button(:disabled="loading" @click="load(true)") {{ loading ? "載入中…" : `載入更多（還有 ${total - shown} 個）` }}
    EventPreview(:card="previewing" :project-id="projectId" :filters="previewFilters" :can-tag="!!canTag" @close="closePreview" @play="(file: EventCardFile) => emit('play', file)" @tag="tagFromPreview")
</template>

<style scoped>
.modebar {
  margin-bottom: 10px;
  max-width: 360px;
}
.correct-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 4px 0 10px;
}
.correct-hint {
  margin: 4px 0 10px;
}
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
/* the rating mirrors the length label: same height and backing, in the opposite corner */
.rate {
  position: absolute;
  left: 6px;
  bottom: 6px;
  display: flex;
  align-items: center;
  height: calc(0.75rem * 1.3 + 2px);
  padding: 0 6px;
  background: rgba(0, 0, 0, 0.7);
  border-radius: 4px;

  :deep(.stars) {
    font-size: 0.75rem;
  }
  :deep(.stars > :not(.on)) {
    color: rgb(255 255 255 / 0.35);
  }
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
