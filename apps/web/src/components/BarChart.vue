<script setup lang="ts">
// One-series column chart in plain SVG. Marks follow a few fixed specs: thin columns (<= 24 px), 4 px rounded
// tops on a square baseline, hairline gridlines, text in the ink colours (never the series colour), a hover tooltip,
// and a table view so nothing depends on seeing the bars.
import { computed, ref } from "vue";
import { niceScale, tickText } from "../charts";

const props = defineProps<{
  title: string;
  /** What one bar measures, for the tooltip and the table ("獨立偵測"). */
  unit: string;
  bars: Array<{ label: string; value: number }>;
  /** Show every n-th x label (the others stay readable through the tooltip). */
  labelEvery?: number;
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

const tipStyle = computed(() => {
  if (hover.value === null) return {};
  const cx = M.left + hover.value * slot.value + slot.value / 2;
  const v = props.bars[hover.value]!.value;
  return { left: `${(cx / W) * 100}%`, top: `${(y(v) / H) * 100}%` };
});
</script>

<template>
  <figure class="chart">
    <figcaption>
      <strong>{{ title }}</strong>
      <button class="link" type="button" :aria-pressed="showTable" @click="showTable = !showTable">
        {{ showTable ? "看圖表" : "看表格" }}
      </button>
    </figcaption>

    <div v-if="!showTable" class="plot">
      <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="`${title}：共 ${total} ${unit}`" @mouseleave="hover = null">
        <g class="grid">
          <template v-for="t in scale.ticks" :key="t">
            <line :x1="M.left" :x2="W - M.right" :y1="y(t)" :y2="y(t)" :class="{ base: t === 0 }" />
            <text :x="M.left - 6" :y="y(t) + 4" text-anchor="end">{{ tickText(t) }}</text>
          </template>
        </g>
        <g>
          <template v-for="(b, i) in bars" :key="i">
            <!-- a wider invisible target than the bar itself -->
            <rect
              :x="M.left + i * slot"
              :y="M.top"
              :width="slot"
              :height="innerH"
              fill="transparent"
              @mouseenter="hover = i"
              @focus="hover = i"
              @blur="hover = null"
              tabindex="0"
              :aria-label="`${b.label}：${b.value} ${unit}`"
            />
            <path :d="path(i, b.value)" class="bar" :class="{ on: hover === i }" pointer-events="none" />
            <text v-if="i % every === 0" class="x" :x="M.left + i * slot + slot / 2" :y="H - 8" text-anchor="middle">{{ b.label }}</text>
          </template>
        </g>
      </svg>
      <div v-if="hover !== null" class="tip" :style="tipStyle" role="status">
        <strong>{{ bars[hover]!.value.toLocaleString("en-US") }}</strong> {{ unit }}
        <div class="muted">{{ bars[hover]!.label }}</div>
      </div>
      <p v-if="total === 0" class="none muted">這個期間沒有資料</p>
    </div>

    <table v-else>
      <thead>
        <tr><th>{{ labelHeader }}</th><th class="num">{{ unit }}</th></tr>
      </thead>
      <tbody>
        <tr v-for="(b, i) in bars" :key="i"><td>{{ b.label }}</td><td class="num">{{ b.value.toLocaleString("en-US") }}</td></tr>
      </tbody>
    </table>
  </figure>
</template>

<style scoped>
.chart {
  --series-1: #2a78d6;
  --grid: #e1e0d9;
  --axis: #c3c2b7;
  margin: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 14px;
}
@media (prefers-color-scheme: dark) {
  .chart {
    --series-1: #3987e5;
    --grid: #2c2c2a;
    --axis: #383835;
  }
}
figcaption {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 6px;
}
.plot {
  position: relative;
}
svg {
  width: 100%;
  height: auto;
  display: block;
}
.grid line {
  stroke: var(--grid);
  stroke-width: 1;
}
.grid line.base {
  stroke: var(--axis);
}
.grid text,
.x {
  fill: var(--muted);
  font-size: 11px;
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
  position: absolute;
  transform: translate(-50%, calc(-100% - 8px));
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
