<script setup lang="ts">
// Species accumulation curve: species found as camera sites are added (mean of random orderings, with its range).
import { computed } from "vue";
import type { AccumulationPoint } from "@/api";
import { niceScale, tickText } from "@/lib/analysis/charts";

const props = defineProps<{ points: AccumulationPoint[] }>();

const W = 640;
const H = 260;
const M = { top: 14, right: 24, bottom: 52, left: 48 };
const iw = W - M.left - M.right;
const ih = H - M.top - M.bottom;

const n = computed(() => props.points.length);
const scale = computed(() => niceScale(Math.max(0, ...props.points.map((p) => p.max))));
const x = (k: number) => M.left + (n.value <= 1 ? iw / 2 : ((k - 1) / (n.value - 1)) * iw);
const y = (v: number) => M.top + ih - (v / scale.value.max) * ih;
const every = computed(() => Math.ceil(n.value / 12));
const band = computed(() =>
  [...props.points.map((p) => `${x(p.samples)},${y(p.max)}`), ...[...props.points].reverse().map((p) => `${x(p.samples)},${y(p.min)}`)].join(" "),
);
const line = computed(() => props.points.map((p) => `${x(p.samples)},${y(p.mean)}`).join(" "));
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 物種累積曲線
      span.muted.small 曲線趨緩代表再增加點位也很少有新物種
    p.none.muted(v-if="n < 2") 相機點位少於 2 個，無法畫出曲線。
    svg(v-else :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="物種累積曲線")
      g.accumulation__grid
        template(v-for="t in scale.ticks" :key="t")
          line(:x1="M.left" :x2="W - M.right" :y1="y(t)" :y2="y(t)" :class="{ base: t === 0 }")
          text(:x="M.left - 6" :y="y(t) + 4" text-anchor="end") {{ tickText(t) }}
      template(v-for="p in points" :key="p.samples")
        text.x(v-if="(p.samples - 1) % every === 0 || p.samples === n" :x="x(p.samples)" :y="H - M.bottom + 16" text-anchor="middle") {{ p.samples }}
      polygon.band(:points="band")
      polyline.line(:points="line")
      circle.dot(v-for="p in points" :key="'c' + p.samples" :cx="x(p.samples)" :cy="y(p.mean)" r="3.5")
        title {{ p.samples }} 個點位：平均 {{ p.mean }} 種（{{ p.min }}–{{ p.max }}）
      text.t(:x="M.left + iw / 2" :y="H - 10" text-anchor="middle") 納入的相機點位數（個）
      text.t(:transform="`translate(14 ${M.top + ih / 2}) rotate(-90)`" text-anchor="middle") 累積物種數（種）
    p.muted.small(v-if="n >= 2") 線為隨機排列點位 100 次的平均，淺色帶為最少到最多；只計已指定物種。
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
svg {
  width: 100%;
  height: auto;
  display: block;
}
.accumulation__grid line {
  stroke: var(--line);
}
.accumulation__grid line.base {
  stroke: var(--muted);
}
.accumulation__grid text,
.x {
  fill: var(--muted);
  font-size: 11px;
}
.t {
  fill: var(--muted);
  font-size: 11.5px;
  font-weight: 600;
}
.band {
  fill: var(--chart);
  opacity: 0.18;
}
.line {
  fill: none;
  stroke: var(--chart);
  stroke-width: 2.5;
  stroke-linejoin: round;
}
.dot {
  fill: var(--surface);
  stroke: var(--chart);
  stroke-width: 2;
}
</style>
