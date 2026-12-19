<script setup lang="ts">
// One-series column chart in plain SVG. Marks follow a few fixed specs: thin columns (<= 24 px), 4 px rounded
// tops on a square baseline, hairline gridlines, text in the ink colours (never the series colour), a hover tooltip,
// and a table view so nothing depends on seeing the bars.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { niceScale, tickText } from "@/lib/analysis/charts";
import { floatNextTo } from "@/lib/floating";

const props = defineProps<{
  title: string;
  /** What one bar measures, for the tooltip and the table ("獨立偵測"). */
  unit: string;
  /** `tip` (optional) is the fuller name used in the tooltip, the table and the screen-reader text, e.g. "03:00–04:00". */
  bars: Array<{ label: string; value: number; tip?: string }>;
  /** Show every n-th x label (the others stay readable through the tooltip). */
  labelEvery?: number;
  /**
   * Labels placed on the column EDGES instead of under each bar: `at` 0 is the left edge of the first bar and
   * `bars.length` the right edge of the last. Use when a bar is a range (an hour) and the label is where it starts.
   * When given, the per-bar labels are not drawn.
   */
  edgeTicks?: Array<{ at: number; text: string }>;
  /** Header for the first table column ("時段"). */
  labelHeader: string;
}>();

const W = 640;
const H = 220;
const M = { top: 12, right: 12, bottom: 28, left: 40 };
const innerW = W - M.left - M.right;
const innerH = H - M.top - M.bottom;
const BAR_MAX = 24;
const R = 4;

const scale = computed(() => niceScale(Math.max(0, ...props.bars.map((b) => b.value))));
const slot = computed(() => innerW / Math.max(1, props.bars.length));
const barW = computed(() => Math.min(BAR_MAX, Math.max(2, slot.value - 2))); // a 2 px gap even when the slot is tight
const y = (v: number) => M.top + innerH - (v / scale.value.max) * innerH;

/** A column with a rounded top and a square foot. */
function path(i: number, v: number): string {
  const x = M.left + i * slot.value + (slot.value - barW.value) / 2;
  const top = y(v);
  const base = M.top + innerH;
  const h = base - top;
  if (h <= 0) return "";
  const r = Math.min(R, h, barW.value / 2);
  const w = barW.value;
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`;
}

const every = computed(() => props.labelEvery ?? Math.max(1, Math.ceil(props.bars.length / 12)));
const hover = ref<number | null>(null);
const showTable = ref(false);
const total = computed(() => props.bars.reduce((s, b) => s + b.value, 0));

// The tip is placed on the bar under the pointer (Floating UI): above it, kept inside the window, so a bar at either end of
// the chart does not push it out of view. A tap on a touch screen focuses the bar, which keeps the tip until a tap elsewhere.
const plotEl = ref<HTMLElement | null>(null);
const tipEl = ref<HTMLElement | null>(null);
let stopFloat: (() => void) | null = null;
watch(
  () => [tipEl.value, hover.value] as const,
  ([tip, i]) => {
    stopFloat?.();
    const bar = i === null ? null : plotEl.value?.querySelector<SVGElement>(`path.bar[data-i="${i}"]`);
    stopFloat = tip && bar ? floatNextTo(bar as unknown as HTMLElement, tip, { placement: "top", padding: 8, onHidden: () => (hover.value = null) }) : null;
  },
  { flush: "post" },
);
onBeforeUnmount(() => stopFloat?.());
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong {{ title }}
      button.link(type="button" :aria-pressed="showTable" @click="showTable = !showTable") {{ showTable ? "看圖表" : "看表格" }}
    .plot(v-if="!showTable" ref="plotEl")
      svg(
        :viewBox="`0 0 ${W} ${H}`"
        role="img"
        :aria-label="`${title}：共 ${total} ${unit}`"
        @mouseleave="hover = null"
      )
        g.bar-chart__grid
          template(v-for="t in scale.ticks" :key="t")
            line(:x1="M.left" :x2="W - M.right" :y1="y(t)" :y2="y(t)" :class="{ base: t === 0 }")
            text(:x="M.left - 6" :y="y(t) + 4" text-anchor="end") {{ tickText(t) }}
        g
          template(v-for="(b, i) in bars" :key="i")
            //- a wider invisible target than the bar itself
            rect(
              :x="M.left + i * slot"
              :y="M.top"
              :width="slot"
              :height="innerH"
              fill="transparent"
              @mouseenter="hover = i"
              @focus="hover = i"
              @blur="hover = null"
              tabindex="0"
              :aria-label="`${b.tip ?? b.label}：${b.value} ${unit}`"
            )
            path.bar(:d="path(i, b.value)" :data-i="i" :class="{ on: hover === i }" pointer-events="none")
            text.x(v-if="!edgeTicks && i % every === 0" :x="M.left + i * slot + slot / 2" :y="H - 8" text-anchor="middle") {{ b.label }}
        g(v-if="edgeTicks")
          template(v-for="t in edgeTicks" :key="t.at")
            line.tick(:x1="M.left + t.at * slot" :x2="M.left + t.at * slot" :y1="M.top + innerH" :y2="M.top + innerH + 4")
            text.x(:x="M.left + t.at * slot" :y="H - 8" text-anchor="middle") {{ t.text }}
      .tip(v-if="hover !== null" ref="tipEl" role="status")
        strong {{ bars[hover]!.value.toLocaleString("en-US") }}
        |  {{ unit }}
        .muted {{ bars[hover]!.tip ?? bars[hover]!.label }}
      p.none.muted(v-if="total === 0") 這個期間沒有資料
    table(v-else)
      thead
        tr
          th {{ labelHeader }}
          th.num {{ unit }}
      tbody
        tr(v-for="(b, i) in bars" :key="i")
          td {{ b.tip ?? b.label }}
          td.num {{ b.value.toLocaleString("en-US") }}
</template>

<style scoped>
.chart {
  --series-1: var(--chart);
  --grid: var(--line);
  --axis: var(--muted);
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
  margin-bottom: 14px;
}
.plot {
  position: relative;
}
svg {
  width: 100%;
  height: auto;
  display: block;
}
.bar-chart__grid line {
  stroke: var(--grid);
  stroke-width: 1;
}
.bar-chart__grid line.base {
  stroke: var(--axis);
}
.bar-chart__grid text,
.x {
  fill: var(--muted);
  font-size: 11px;
}
.tick {
  stroke: var(--axis);
  stroke-width: 1;
}
.bar {
  fill: var(--series-1);
  opacity: 0.9;
}
.bar.on {
  opacity: 1;
}
rect:focus {
  outline: none;
}
rect:focus-visible {
  stroke: var(--accent);
  stroke-width: 2;
}
.tip {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--z-overlay);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 0.85rem;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}
.none {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}
th,
td {
  text-align: left;
  padding: 4px 8px;
  border-bottom: 1px solid var(--line);
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
