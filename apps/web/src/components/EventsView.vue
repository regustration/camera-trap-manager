<script setup lang="ts">
// The left column of the events tab: one compact card per event. Click a card to open it on the right.
// Untagged events sit on the warning colour (no label: the colour is the signal); tagged ones have no background.
import { computed, nextTick, ref, watch } from "vue";
import { api, type EventRow, type ProjectBatch } from "../api";
import { batchTitle } from "../batches";
import BatchBar, { type BatchAction } from "./BatchBar.vue";
import { describeObservation, eventSummary, formatDuration } from "../format";
import { isTagged } from "../tagging";

const props = defineProps<{
  events: EventRow[];
  tz: string;
  canEdit: boolean;
  activeEventId: string | null;
  /** The batch on screen; null = all batches of the deployment. */
  batch: ProjectBatch | null;
  /** The deployment's batches (names for the dividers shown when all of them are listed). */
  batches: ProjectBatch[];
  /** Events of these (archived) batches are read-only: they cannot be picked for "mark as blank". */
  lockedBatchIds: ReadonlySet<string>;
  /** A batch state change is being saved. */
  batchBusy?: boolean;
}>();
const emit = defineEmits<{ select: [event: EventRow]; blank: [eventIds: string[]]; "batch-action": [action: BatchAction] }>();

const isLocked = (e: EventRow) => !!e.batchId && props.lockedBatchIds.has(e.batchId);

type Filter = "ALL" | "UNTAGGED" | "TAGGED";
const filter = ref<Filter>("ALL");

const counts = computed(() => ({
  ALL: props.events.length,
  UNTAGGED: props.events.filter((e) => !isTagged(e)).length,
  TAGGED: props.events.filter(isTagged).length,
}));
const shown = computed(() =>
  filter.value === "ALL" ? props.events : props.events.filter((e) => (filter.value === "TAGGED") === isTagged(e)),
);
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "UNTAGGED", label: "未標記" },
  { key: "TAGGED", label: "已標記" },
];

const batchName = computed(() => new Map(props.batches.map((b) => [b.id, batchTitle(b)])));
/** With every batch listed, a heading marks where each SD card begins. */
const showDividers = computed(() => props.batch === null && props.batches.length > 1);
const startsBatch = (i: number) => showDividers.value && (i === 0 || shown.value[i - 1]!.batchId !== shown.value[i]!.batchId);

const thumbOf = (e: EventRow) => e.media.find((m) => m.hasThumb)?.id ?? null;

// ---- keep the open event in view: moving on with the keyboard must not leave it scrolled out of the list
const listEl = ref<HTMLElement | null>(null);
watch(
  () => props.activeEventId,
  async (id) => {
    if (!id) return;
    await nextTick();
    listEl.value?.querySelector(`[data-event-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  },
);

// ---- picking events for a batch action (only untagged ones can be picked: batch never overwrites tagging)
const picked = ref<Set<string>>(new Set());
const confirming = ref(false);
let lastClicked: string | null = null;

const pickable = computed(() => shown.value.filter((e) => !isTagged(e) && !isLocked(e)));
const pickedCount = computed(() => picked.value.size);

// Events that got tagged (or vanished) while picked drop out of the selection by themselves.
watch(
  () => props.events,
  (events) => {
    const open = new Set(events.filter((e) => !isTagged(e) && !isLocked(e)).map((e) => e.id));
    const keep = [...picked.value].filter((id) => open.has(id));
    if (keep.length !== picked.value.size) picked.value = new Set(keep);
    if (picked.value.size === 0) confirming.value = false;
  },
);
// Changing the filter must not leave invisible events selected: the batch would act on things you cannot see.
watch(filter, () => {
  const visible = new Set(pickable.value.map((e) => e.id));
  picked.value = new Set([...picked.value].filter((id) => visible.has(id)));
  confirming.value = false;
});

function toggle(e: MouseEvent, ev: EventRow) {
  const next = new Set(picked.value);
  const on = !next.has(ev.id);
  if (e.shiftKey && lastClicked) {
    // shift-click: the whole run between the last click and this one, among what is on screen
    const ids = pickable.value.map((x) => x.id);
    const a = ids.indexOf(lastClicked);
    const b = ids.indexOf(ev.id);
    if (a >= 0 && b >= 0) for (const id of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) on ? next.add(id) : next.delete(id);
  } else if (on) next.add(ev.id);
  else next.delete(ev.id);
  lastClicked = ev.id;
  picked.value = next;
  confirming.value = false;
}
const pickAll = () => {
  picked.value = new Set(pickable.value.map((e) => e.id));
  confirming.value = false;
};
const clearPicked = () => {
  picked.value = new Set();
  confirming.value = false;
};
function confirmBlank() {
  emit("blank", [...picked.value]);
  confirming.value = false;
}
</script>

<template>
  <div class="col">
    <!-- stays at the top of the scrolling column: progress and filters remain in view while the list moves -->
    <div class="head">
    <BatchBar
      v-if="batches.length"
      :batch="batch"
      :events="events"
      :batch-count="batches.length"
      :can-edit="canEdit"
      :busy="batchBusy"
      :tz="tz"
      @act="emit('batch-action', $event)"
    />

    <nav class="filters" aria-label="事件篩選">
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

    <div v-if="canEdit && pickable.length && (pickedCount || filter === 'UNTAGGED')" class="bulk" role="toolbar" aria-label="批次標記">
      <template v-if="!pickedCount">
        <button type="button" @click="pickAll">全選 {{ pickable.length }} 個</button>
        <span class="muted small">Shift 連選；已標記的不會被覆蓋</span>
      </template>
      <template v-else-if="!confirming">
        <strong>已選 {{ pickedCount }} 個</strong>
        <button type="button" class="primary" @click="confirming = true">標為空拍</button>
        <button type="button" @click="pickAll">全選未標記</button>
        <button type="button" class="link" @click="clearPicked">取消</button>
      </template>
      <template v-else>
        <strong>把這 {{ pickedCount }} 個都標為空拍？</strong>
        <button type="button" class="primary" @click="confirmBlank">確定</button>
        <button type="button" @click="confirming = false">取消</button>
        <span class="muted small">標錯可在各事件裡刪除標記。</span>
      </template>
    </div>
    </div>

    <ul ref="listEl" class="events" aria-label="事件清單">
      <template v-for="(e, i) in shown" :key="e.id">
      <li v-if="startsBatch(i)" class="divider" role="presentation">{{ (e.batchId && batchName.get(e.batchId)) || "（未分批）" }}</li>
      <li
        :data-event-id="e.id"
        :class="{ untagged: !isTagged(e), active: e.id === activeEventId, picked: picked.has(e.id) }"
      >
        <!-- the checkbox sits beside the card button, not inside it: a button must not contain another control -->
        <label v-if="canEdit && !isTagged(e) && !isLocked(e)" class="pick" title="選取（批次標為空拍）">
          <input
            type="checkbox"
            :checked="picked.has(e.id)"
            :aria-label="`選取 ${eventSummary(e, tz).date} ${eventSummary(e, tz).time} 的事件`"
            @click="toggle($event, e)"
          />
        </label>

        <button type="button" class="card" :aria-current="e.id === activeEventId" @click="emit('select', e)">
          <span class="thumb">
            <img v-if="thumbOf(e)" :src="api.thumbUrl(thumbOf(e)!)" :alt="''" loading="lazy" />
            <span v-else class="ph">{{ e.media.length ? "處理中…" : "沒有檔案" }}</span>
            <span v-if="e.media.length > 1" class="count">+{{ e.media.length - 1 }}</span>
            <span v-if="e.keepBackup" class="keep" :title="e.media.every((m) => m.backedUp) ? '原始檔已備份' : '已標為需備份，尚未全部複製'">
              {{ e.media.length && e.media.every((m) => m.backedUp) ? "已備份" : "需備份" }}
            </span>
          </span>
          <span class="info">
            <span class="when mono">{{ eventSummary(e, tz).date }} {{ eventSummary(e, tz).time }}</span>
            <span class="meta">
              {{ eventSummary(e, tz).files }} 個檔案<template v-if="eventSummary(e, tz).durationSec"> · {{ formatDuration(eventSummary(e, tz).durationSec) }}</template>
            </span>
            <span v-if="e.observations.length" class="chips">
              <span v-for="o in e.observations" :key="o.id" class="chip" :class="o.type">{{ describeObservation(o) }}</span>
            </span>
            <!-- not drawn, but a screen reader still hears which cards are left to do -->
            <span v-if="!isTagged(e) && !e.observations.length" class="sr">未標記</span>
          </span>
        </button>
      </li>
      </template>
      <li v-if="shown.length === 0" class="empty muted">沒有符合的事件</li>
    </ul>
  </div>
</template>

<style scoped>
.col {
  min-width: 0;
}
.head {
  position: sticky;
  top: -3px; /* the column has 3px of padding above it; stick flush to the edge */
  z-index: 3;
  padding-top: 3px;
  background: var(--bg);
}
.filters {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}
.filters button {
  flex: 1;
  padding-left: 6px;
  padding-right: 6px;
}
.filters button.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.divider {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--line);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted);
}
.n {
  opacity: 0.75;
  margin-left: 2px;
}
.bulk {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  align-items: center;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 8px;
  font-size: 0.9rem;
}
.events {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.events > li {
  position: relative;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: transparent; /* tagged: no background */
}
.events > li.untagged {
  background: var(--untagged-bg); /* still to do: a stronger warning tint so it stands out */
  border-color: var(--suspect);
}
.events > li.picked {
  box-shadow: 0 0 0 2px var(--accent);
}
.events > li.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent);
}
.card {
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.card:hover .thumb {
  filter: brightness(1.08);
}
.card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.thumb {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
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
  color: #aaa;
  line-height: 1.2;
}
.count {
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
.keep {
  position: absolute;
  right: 6px;
  top: 6px;
  background: var(--accent);
  color: var(--accent-text);
  font-size: 0.75rem;
  line-height: 1.3;
  padding: 1px 6px;
  border-radius: 4px;
}
.info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px 10px;
}
.when {
  font-weight: 600;
  font-size: 0.9rem;
}
.meta {
  font-size: 0.85rem;
  color: var(--muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 4px;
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
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.pick {
  position: absolute;
  left: 6px;
  top: 6px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.55);
  cursor: pointer;
}
.pick input {
  margin: 0;
}
.small {
  font-size: 0.8rem;
}
.events > li.empty {
  border: none;
  text-align: center;
  padding: 24px 8px;
}
</style>
