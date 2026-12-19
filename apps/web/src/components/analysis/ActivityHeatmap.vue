<script setup lang="ts">
// Heatmap: when each species is active (rows = species, columns = local hour). Colour is scaled per species so a
// rare species' pattern stays readable next to a common one (the same chart the report has).
// The cells carry no numbers: point at one to read its count (mouse), or tap it (touch screen: the tip stays until a
// tap elsewhere, because a finger leaves the cell the moment it lifts).
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { ProjectStats } from "@/api";
import { type HeatmapCell, type HeatmapRow, heatmapRows, hourLabel, hourRange } from "@/lib/analysis/charts";
import { floatNextTo } from "@/lib/floating";

const props = defineProps<{ species: ProjectStats["species"]; limit?: number }>();

const DEFAULT_COUNT = props.limit ?? 8;
const keyOf = (s: { speciesId: string | null }) => s.speciesId ?? "__none__";
// Species that were seen at all, most detected first: the ones the person can choose from.
// Native animals first, then the alien species as their own group (the same order the rows are drawn in).
const seen = computed(() => props.species.filter((s) => s.hourly.length === 24 && s.hourly.some((v) => v > 0)));
const options = computed(() => [...seen.value.filter((s) => s.alien !== true), ...seen.value.filter((s) => s.alien === true)]);
// null = nothing chosen yet, so the most detected few are shown. Once the person chooses, their choice stays
// (minus species that a new filter made disappear).
const chosenKeys = ref<string[] | null>(null);
const selected = computed(() => {
  const all = options.value.map(keyOf);
  // Default: the most detected native animals plus every alien species (those are what a survey wants to see).
  if (chosenKeys.value === null) {
    return new Set([...options.value.filter((s) => s.alien !== true).slice(0, DEFAULT_COUNT), ...options.value.filter((s) => s.alien === true)].map(keyOf));
  }
  return new Set(chosenKeys.value.filter((k) => all.includes(k)));
});
const rows = computed(() => heatmapRows(options.value.filter((s) => selected.value.has(keyOf(s))), Number.POSITIVE_INFINITY));
function toggle(k: string) {
  const next = new Set(selected.value);
  if (next.has(k)) next.delete(k);
  else next.add(k);
  chosenKeys.value = options.value.map(keyOf).filter((x) => next.has(x));
}
const selectAll = () => (chosenKeys.value = options.value.map(keyOf));
const selectNone = () => (chosenKeys.value = []);
const selectTop = () => (chosenKeys.value = null);

interface Hover {
  row: HeatmapRow;
  cell: HeatmapCell;
  /** The cell's element: the tip is placed on it. */
  el: HTMLElement;
}
// shallow: the rows and cells are compared by identity to highlight the one under the pointer.
const hover = shallowRef<Hover | null>(null);
// An empty cell has nothing to tell: no tooltip, no outline.
const show = (el: HTMLElement, row: HeatmapRow, cell: HeatmapCell) => (hover.value = cell.count > 0 ? { row, cell, el } : null);
let lastPointer = "mouse";
/** A mouse (or pen) shows the tip while it is over the cell. A finger is handled by tap(): it is "over" a cell only while down. */
function point(e: PointerEvent, row: HeatmapRow, cell: HeatmapCell) {
  if (e.pointerType !== "touch") show(e.currentTarget as HTMLElement, row, cell);
}
function leave(e: PointerEvent) {
  if (e.pointerType !== "touch") hover.value = null;
}
/** A tap on a cell shows its tip and keeps it; tapping the same cell again hides it. */
function tap(e: MouseEvent, row: HeatmapRow, cell: HeatmapCell) {
  if (lastPointer !== "touch") return;
  if (hover.value?.cell === cell) hover.value = null;
  else show(e.currentTarget as HTMLElement, row, cell);
}
const percent = (share: number) => (share > 0 && share < 0.01 ? "<1" : String(Math.round(share * 100)));

// ---- the species list: a button that opens a floating list of toggles
const listOpen = ref(false);
const listBtn = ref<HTMLElement | null>(null);
const listEl = ref<HTMLElement | null>(null);
let stopList: (() => void) | null = null;
watch(
  listEl,
  (el) => {
    stopList?.();
    stopList = el && listBtn.value ? floatNextTo(listBtn.value, el, { placement: "bottom-start", padding: 8, onHidden: () => (listOpen.value = false) }) : null;
  },
  { flush: "post" },
);
function onListOutside(e: MouseEvent) {
  const t = e.target as Node;
  if (listOpen.value && !listBtn.value?.contains(t) && !listEl.value?.contains(t)) listOpen.value = false;
}

// ---- the tip is placed on the cell (Floating UI): above it, below it near the top edge, kept inside the window
const tipEl = ref<HTMLElement | null>(null);
let stopFloat: (() => void) | null = null;
watch(
  () => [tipEl.value, hover.value?.el] as const,
  ([tip, cell]) => {
    stopFloat?.();
    stopFloat = tip && cell ? floatNextTo(cell, tip, { placement: "top", padding: 8, onHidden: () => (hover.value = null) }) : null;
  },
  { flush: "post" },
);
// a tap anywhere but on a cell, or Esc, hides a tip that a tap left in place
function onOutside(e: PointerEvent) {
  lastPointer = e.pointerType;
  if (hover.value && e.pointerType === "touch" && !(e.target as HTMLElement).closest(".cell")) hover.value = null;
}
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  hover.value = null;
  if (listOpen.value) {
    listOpen.value = false;
    listBtn.value?.focus();
  }
}
onMounted(() => {
  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey);
  document.addEventListener("click", onListOutside);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onOutside, true);
  document.removeEventListener("keydown", onKey);
  document.removeEventListener("click", onListOutside);
  stopFloat?.();
  stopList?.();
});
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 各物種出沒時段
      span.muted.small 顏色越深，代表該物種越常在該時段出現（各物種以自己的最大值為準）；把滑鼠移到格子上（觸控螢幕點一下格子）可看次數
    p.none.muted(v-if="!options.length") 這個條件下還沒有已標記的動物紀錄。
    template(v-else)
      .picker
        button.picker__btn(
          ref="listBtn"
          type="button"
          aria-haspopup="true"
          :aria-expanded="listOpen"
          @click="listOpen = !listOpen"
        )
          | 顯示的物種（{{ selected.size }} ／ {{ options.length }}）
          svg(viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
            path(d="M6 9l6 6 6-6")
    p.none.muted(v-if="options.length && !rows.length") 請至少選一個物種。
    .scroll(v-else-if="rows.length")
      .heatmap__grid(@pointerleave="leave")
        .corner 時刻（當地時間，時）
        //- Labels sit on the cell edges: "03" is the moment 03:00 starts, so the cell right of it is 03:00-04:00.
        .hour(v-for="h in 24" :key="h")
          span.tick(v-if="(h - 1) % 3 === 0") {{ hourLabel(h - 1) }}
          span.tick.end(v-if="h === 24") 24
        .totalh 總次數
        template(v-for="(r, ri) in rows" :key="r.key")
          //- the alien species are a group of their own below the natives
          .heat-group.alien(v-if="r.alien && (ri === 0 || !rows[ri - 1]!.alien)") 外來種
          .name(:title="r.name" :class="{ on: hover?.row === r }") {{ r.name }}
          .cell(
            v-for="c in r.cells"
            :key="c.hour"
            role="img"
            :aria-label="`${r.name} ${hourRange(c.hour)}：${c.count} 次獨立偵測`"
            :class="{ zero: c.count === 0, on: hover?.cell === c }"
            :style="c.count ? { background: `color-mix(in srgb, var(--chart) ${Math.round(12 + c.t * 88)}%, transparent)` } : undefined"
            @pointerenter="point($event, r, c)"
            @pointermove="point($event, r, c)"
            @click="tap($event, r, c)"
          )
          .totalv {{ r.total.toLocaleString("en-US") }} 次
    Teleport(to="body")
      .picker__list(v-if="listOpen" ref="listEl" role="group" aria-label="選擇要顯示的物種")
        .picker__bar
          button.link(type="button" @click="selectTop") 預設
          button.link(type="button" @click="selectAll") 全選
          button.link(type="button" @click="selectNone") 全不選
        p.muted.small.hint 預設：原生前 {{ DEFAULT_COUNT }} 名＋外來種
        ul
          li(v-for="s in options" :key="keyOf(s)")
            label(:class="{ alien: s.alien }")
              input(type="checkbox" :checked="selected.has(keyOf(s))" @change="toggle(keyOf(s))")
              span.nm {{ s.name }}
              span.alien-tag(v-if="s.alien") 外來種
      .heat-tip(v-if="hover" ref="tipEl" role="status")
        strong {{ hover.row.name }}
        span.when {{ hourRange(hover.cell.hour) }}
        span {{ hover.cell.count }} 次獨立偵測（佔該物種的 {{ percent(hover.cell.share) }}%）
</template>

<style scoped>
.chart {
  margin: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
}
figcaption {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-bottom: 14px;
}
.scroll {
  overflow-x: auto;
  padding-top: 4px;
}
.picker {
  margin-bottom: 12px;
}
.picker__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.9rem;

  &[aria-expanded="true"] {
    border-color: var(--accent);
    color: var(--accent);
  }
}
.picker__list {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-menu);
  width: min(320px, 92vw);
  max-height: var(--float-max-h);
  overflow-y: auto;
  padding: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);

  .picker__bar {
    display: flex;
    gap: 14px;
    padding: 0 4px 2px;
  }
  .hint {
    margin: 0 4px 6px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
    user-select: none;

    &:hover {
      background: var(--ok-bg);
    }
    input {
      margin: 0;
    }
  }
  .nm {
    flex: 1;
  }
}
.alien-tag {
  color: #a3306f;
}
.alien-tag {
  font-size: 0.7rem;
  font-weight: 600;
  color: color-mix(in srgb, #a3306f 55%, var(--text));
}
.heat-group {
  grid-column: 1 / -1;
  margin-top: 6px;
  padding-left: 2px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.heat-group.alien {
  margin-top: 14px;
  color: color-mix(in srgb, #a3306f 55%, var(--text));
  border-bottom-color: #a3306f66;
}
.heatmap__grid {
  display: grid;
  grid-template-columns: 9rem repeat(24, minmax(22px, 1fr)) 5.5rem;
  gap: 2px;
  min-width: 780px;
  align-items: center;
}
.corner,
.hour,
.totalh {
  font-size: 0.72rem;
  color: var(--muted);
  text-align: center;
}
.corner {
  text-align: right;
  padding-right: 8px;
}
.hour {
  position: relative;
  height: 1.2rem;
}
.tick {
  position: absolute;
  left: 0;
  top: 0;
  transform: translateX(-50%);
  font-variant-numeric: tabular-nums;
}
.tick.end {
  left: auto;
  right: 0;
  transform: translateX(50%);
}
.tick::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 100%;
  height: 4px;
  width: 1px;
  background: var(--muted);
}
.name {
  text-align: right;
  padding-right: 8px;
  font-size: 0.9rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.name.on {
  font-weight: 600;
}
.cell {
  height: 26px;
  border-radius: 3px;
  cursor: default;
}
.cell.zero {
  background: var(--line);
  opacity: 0.5;
}
.cell.on {
  outline: 2px solid var(--text);
  outline-offset: 0;
  position: relative;
}
.totalh,
.totalv {
  text-align: right;
  padding-right: 6px;
}
.totalv {
  font-size: 0.82rem;
  font-weight: 600;
  color: color-mix(in srgb, #c9741a 70%, var(--text));
  font-variant-numeric: tabular-nums;
}
</style>

<style>
/* Teleported to <body>, so it cannot be scoped. */
.heat-tip {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-overlay);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--text);
  color: var(--surface);
  font-size: 0.82rem;
  line-height: 1.4;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.25);
  white-space: nowrap;
}
.heat-tip .when {
  opacity: 0.8;
  font-variant-numeric: tabular-nums;
}
</style>
