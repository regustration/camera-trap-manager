<script setup lang="ts">
// Lines: abundance index per month for the most detected species (effort-corrected, so months compare fairly).
import { computed } from "vue";
import type { TrendStats } from "@/api";
import { niceScale, tickText } from "@/lib/analysis/charts";
import { METRIC_TEXT, type Metric, abundance } from "@/lib/analysis/metric";

const props = defineProps<{ trend: TrendStats; metric: Metric }>();

const COLORS = ["#2f7d5b", "#e08a2b", "#3b6fb6", "#8a5bb5", "#c4475a"];
const W = 640;
const H = 300;
const M = { top: 14, right: 24, bottom: 52, left: 52 };
const iw = W - M.left - M.right;
const ih = H - M.top - M.bottom;

const n = computed(() => props.trend.months.length);
const series = computed(() =>
  props.trend.species.map((s, si) => ({
    name: s.name,
    color: COLORS[si % COLORS.length]!,
    // under 1 camera-day in a month: no point (a false zero or a spike from nothing)
    pts: s.detections.map((c, i) => ((props.trend.cameraDays[i] ?? 0) >= 1 ? abundance(props.metric, c, props.trend.cameraDays[i]!) : null)),
  })),
);
const scale = computed(() => niceScale(Math.max(0, ...series.value.flatMap((s) => s.pts.map((v) => v ?? 0))), 4, false));
const x = (i: number) => M.left + (n.value === 1 ? iw / 2 : (i / (n.value - 1)) * iw);
const y = (v: number) => M.top + ih - (v / scale.value.max) * ih;
const every = computed(() => Math.ceil(n.value / 12));

/** Runs of consecutive months that have a value (a gap breaks the line). */
function runs(pts: Array<number | null>): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  pts.forEach((v, i) => {
    if (v === null) {
      if (cur.length > 1) out.push(cur.join(" "));
      cur = [];
    } else cur.push(`${x(i)},${y(v)}`);
  });
  if (cur.length > 1) out.push(cur.join(" "));
  return out;
}
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 主要物種的月別趨勢
      span.muted.small 偵測最多的前幾種動物每月的 {{ METRIC_TEXT[metric].short }}（除以當月調查努力量）
    p.none.muted(v-if="!series.length || !n") 這個條件下還沒有已標記的動物紀錄。
    template(v-else)
      svg(:viewBox="`0 0 ${W} ${H}`" role="img" aria-label="主要物種的月別趨勢")
        g.trend__grid
          template(v-for="t in scale.ticks" :key="t")
            line(:x1="M.left" :x2="W - M.right" :y1="y(t)" :y2="y(t)" :class="{ base: t === 0 }")
            text(:x="M.left - 6" :y="y(t) + 4" text-anchor="end") {{ tickText(t) }}
        template(v-for="(m, i) in trend.months" :key="m")
          text.x(v-if="i % every === 0" :x="x(i)" :y="H - M.bottom + 16" text-anchor="middle") {{ m.replace("-", "/") }}
        g(v-for="s in series" :key="s.name")
          polyline(v-for="(r, ri) in runs(s.pts)" :key="ri" :points="r" fill="none" :stroke="s.color" stroke-width="2.5" stroke-linejoin="round")
          template(v-for="(v, i) in s.pts" :key="i")
            circle(v-if="v !== null" :cx="x(i)" :cy="y(v)" r="3.5" :stroke="s.color" stroke-width="2" fill="var(--surface)")
              title {{ s.name }} {{ trend.months[i] }}：{{ v }}
        text.t(:x="M.left + iw / 2" :y="H - 10" text-anchor="middle") 月份（年/月）
        text.t(:transform="`translate(12 ${M.top + ih / 2}) rotate(-90)`" text-anchor="middle") {{ METRIC_TEXT[metric].short }}（{{ METRIC_TEXT[metric].unit }}）
      ul.legend
        li(v-for="s in series" :key="s.name")
          span.sw(:style="{ background: s.color }")
          | {{ s.name }}
      p.muted.small 當月調查努力量不足 1 台日時不畫點（線會中斷）。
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
.trend__grid line {
  stroke: var(--line);
}
.trend__grid line.base {
  stroke: var(--muted);
}
.trend__grid text,
.x {
  fill: var(--muted);
  font-size: 11px;
}
.t {
  fill: var(--muted);
  font-size: 11.5px;
  font-weight: 600;
}
.legend {
  list-style: none;
  margin: 4px 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 0.85rem;
}
.sw {
  display: inline-block;
  width: 14px;
  height: 4px;
  border-radius: 2px;
  margin-right: 6px;
  vertical-align: middle;
}
</style>
