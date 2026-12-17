<script setup lang="ts">
// The left column of the events tab: one compact card per event. Click a card to open it on the right.
// Untagged events sit on the warning colour (no label: the colour is the signal); tagged ones have no background.
import { computed, nextTick, ref, watch } from "vue";
import { api, type EventRow, type ProjectBatch } from "@/api";
import { batchTitle } from "@/lib/batches";
import BatchBar, { type BatchAction } from "@/components/upload/BatchBar.vue";
import WhenStamp from "@/components/shared/WhenStamp.vue";
import { eventSummary, formatDuration, summarizeObservations } from "@/lib/format";
import { isTagged } from "@/lib/tagging/tagging";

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

// Two toggles: 未標記 / 已標記. Neither pressed ("ALL") shows every event; pressing the pressed one again goes back to that.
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
const FILTERS: Array<{ key: "UNTAGGED" | "TAGGED"; label: string }> = [
  { key: "UNTAGGED", label: "未標記" },
  { key: "TAGGED", label: "已標記" },
];

const batchName = computed(() => new Map(props.batches.map((b) => [b.id, batchTitle(b)])));
/** With every batch listed, a heading marks where each SD card begins. */
const showDividers = computed(() => props.batch === null && props.batches.length > 1);
const startsBatch = (i: number) => showDividers.value && (i === 0 || shown.value[i - 1]!.batchId !== shown.value[i]!.batchId);

/** "41 秒" becomes the number plus a tiny "SEC" tag (one full-width character wide); "3:03" has no unit. */
function durationParts(sec: number | null): { value: string; unit: boolean } {
  const text = formatDuration(sec);
  return text.endsWith(" 秒") ? { value: text.slice(0, -2), unit: true } : { value: text, unit: false };
}

const thumbOf = (e: EventRow) => e.media.find((m) => m.hasThumb)?.id ?? null;

// ---- keep the open event in view: moving on with the keyboard must not leave it scrolled out of the list
const listEl = ref<HTMLElement | null>(null);
watch(
  () => props.activeEventId,
  async (id) => {
    if (!id) return;
    await nextTick();
    const row = listEl.value?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(id)}"]`);
    if (!row) return;
    // the sticky progress/filter header covers the top of the scroll column: keep the row (and its 2px ring) below it
    const head = listEl.value?.closest(".col")?.querySelector<HTMLElement>(".head");
    row.style.scrollMarginTop = `${(head?.offsetHeight ?? 0) + 4}px`;
    row.scrollIntoView({ block: "nearest" });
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

<template lang="pug">
  .col
    //- stays at the top of the scrolling column: progress and filters remain in view while the list moves
    .head
      BatchBar(
        v-if="batches.length"
        :batch="batch"
        :events="events"
        :batch-count="batches.length"
        :can-edit="canEdit"
        :busy="batchBusy"
        @act="emit('batch-action', $event)"
      )
      nav.filters(aria-label="事件篩選")
        button(
          v-for="f in FILTERS"
          :key="f.key"
          :class="{ on: filter === f.key }"
          :aria-pressed="filter === f.key"
          :title="filter === f.key ? '再按一次顯示全部事件' : undefined"
          @click="filter = filter === f.key ? 'ALL' : f.key"
        )
          | {{ f.label }} 
          span.n {{ counts[f.key] }}
      .bulk(
        v-if="canEdit && pickable.length && (pickedCount || filter === 'UNTAGGED')"
        role="toolbar"
        aria-label="批次標記"
      )
        template(v-if="!pickedCount")
          button(type="button" @click="pickAll") 全選 {{ pickable.length }} 個
          span.muted.small Shift 連選；已標記的不會被覆蓋
        template(v-else-if="!confirming")
          strong 已選 {{ pickedCount }} 個
          button.primary(type="button" @click="confirming = true") 標為空拍
          button(type="button" @click="pickAll") 全選未標記
          button.link(type="button" @click="clearPicked") 取消
        template(v-else)
          strong 把這 {{ pickedCount }} 個都標為空拍？
          button.primary(type="button" @click="confirmBlank") 確定
          button(type="button" @click="confirming = false") 取消
          span.muted.small 標錯可在各事件裡刪除標記。
    ul.events(ref="listEl" aria-label="事件清單")
      template(v-for="(e, i) in shown" :key="e.id")
        li.divider(v-if="startsBatch(i)" role="presentation") {{ (e.batchId && batchName.get(e.batchId)) || "（未分批）" }}
        li(
          :data-event-id="e.id"
          :class="{ untagged: !isTagged(e), active: e.id === activeEventId, picked: picked.has(e.id) }"
        )
          //- the checkbox sits beside the card button, not inside it: a button must not contain another control
          label.pick(v-if="canEdit && !isTagged(e) && !isLocked(e)" title="選取（批次標為空拍）")
            input(
              type="checkbox"
              :checked="picked.has(e.id)"
              :aria-label="`選取 ${eventSummary(e, tz).date} ${eventSummary(e, tz).time} 的事件`"
              @click="toggle($event, e)"
            )
          button.card(type="button" :aria-current="e.id === activeEventId" @click="emit('select', e)")
            span.thumb
              img(v-if="thumbOf(e)" :src="api.thumbUrl(thumbOf(e)!)" :alt="''" loading="lazy")
              span.ph(v-else) {{ e.media.length ? "處理中…" : "沒有檔案" }}
              //- one file: only how long it is; several: a stack icon with the file count, then the total length
              span.count(
                v-if="e.media.length > 1 || eventSummary(e, tz).durationSec"
                :title="e.media.length > 1 ? `${e.media.length} 個檔案` : undefined"
              )
                template(v-if="e.media.length > 1")
                  svg.stack(viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true")
                    rect(x="8" y="8" width="13" height="13" rx="2")
                    path(d="M16 4H5a1 1 0 0 0-1 1v11")
                  span.sr {{ e.media.length }} 個檔案
                  span(aria-hidden="true") {{ e.media.length }}
                span.dot(v-if="e.media.length > 1 && eventSummary(e, tz).durationSec" aria-hidden="true") ·
                template(v-if="eventSummary(e, tz).durationSec")
                  span {{ durationParts(eventSummary(e, tz).durationSec).value }}
                  //- vector text squeezed to one character width (textLength): stays sharp, unlike a CSS transform
                  svg.unit(v-if="durationParts(eventSummary(e, tz).durationSec).unit" viewBox="0 0 12 9" role="img" aria-label="秒")
                    title 秒
                    text(x="0" y="8.4" font-size="9.5" font-weight="700" fill="currentColor" textLength="12" lengthAdjust="spacingAndGlyphs") SEC
              span.keep(
                v-if="e.keepBackup"
                :title="e.media.every((m) => m.backedUp) ? '原始檔已備份' : '已標為需備份，尚未全部複製'"
              ) {{ e.media.length && e.media.every((m) => m.backedUp) ? "已備份" : "需備份" }}
            span.info
              WhenStamp.when.mono(:at="e.startAt" :tz="tz")
              span.side
                span.chips(v-if="e.observations.length")
                  span.chip(v-for="c in summarizeObservations(e.observations)" :key="c.key" :class="c.type") {{ c.label }}
              //- not drawn, but a screen reader still hears which cards are left to do
              span.sr(v-if="!isTagged(e) && !e.observations.length") 未標記
      li.empty.muted(v-if="shown.length === 0") 沒有符合的事件
</template>

<style scoped>
.col {
  min-width: 0;
}
.head {
  position: sticky;
  top: 0;
  z-index: 3;
  padding-block: 4px 8px;
  padding-inline: 2px;
  margin-inline: -3px;
  background: var(--bg);
}
.filters {
  display: flex;
  flex-wrap: wrap; /* the narrow list column cannot hold all three on one row, and must not scroll sideways */
  gap: 6px;
}
.filters button {
  flex: 1;
  padding: 4px 6px;
  font-size: 0.85rem;
  white-space: nowrap;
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
  padding: 3px 0 0; /* the sticky header above would hide the top of the 2px active ring */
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
  display: flex;
  align-items: center;
  gap: 4px;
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
.unit {
  display: inline-block;
  width: 1em; /* as wide as one full-width character such as 秒 */
  height: 0.75em;
  margin-left: -1px;
  overflow: visible;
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
/* the time, and under it (on its own row, so a narrow card never squeezes it) what was tagged */
.info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 8px 10px 10px;
}
.when {
  flex: none;
}
.side {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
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
/* Narrow screens: keep each card at its width and lay them out left to right, wrapping onto new rows. */
@media (max-width: 900px) {
  .head {
    position: static;
    margin-inline: 0; /* the list column has no side padding here: the -3px would stick out */
  }
  /* as many columns as fit at 150px minimum; the cards stretch to fill the row */
  .events {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    align-items: stretch;
  }
  .events > li.divider {
    grid-column: 1 / -1;
    position: static;
  }
  .events > li.empty {
    grid-column: 1 / -1;
  }
}
</style>
