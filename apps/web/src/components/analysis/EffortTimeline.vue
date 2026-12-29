<script setup lang="ts">
import { siteName } from "@ctm/core/site";
// Timeline: when each camera was working. Gaps explain low monthly counts.
import { computed } from "vue";
import type { DeploymentStat } from "@/api";

const props = defineProps<{ deployments: DeploymentStat[] }>();

const rows = computed(() =>
  props.deployments
    .filter((d) => d.effortFrom && d.effortTo)
    .map((d) => ({
      d,
      a: Date.parse(d.effortFrom!),
      b: Date.parse(d.effortTo!),
      // one bar per stretch the camera worked: the blank between two cards stays blank
      bars: (d.effortPeriods?.length ? d.effortPeriods : [{ from: d.effortFrom!, to: d.effortTo! }]).map((p) => ({ a: Date.parse(p.from), b: Date.parse(p.to) })),
    }))
    .sort((p, q) => p.a - q.a),
);
const min = computed(() => Math.min(...rows.value.map((r) => r.a)));
const max = computed(() => Math.max(...rows.value.map((r) => r.b)));
const span = computed(() => Math.max(1, max.value - min.value));
const pct = (ms: number) => ((ms - min.value) / span.value) * 100;
const ticks = computed(() => Array.from({ length: 6 }, (_, i) => new Date(min.value + (span.value * i) / 5).toISOString().slice(0, 10).replace(/-/g, "/")));
const name = (d: DeploymentStat) => siteName(d);
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 調查努力量時間線
      span.muted.small 每個點位實際運作的期間；空白處代表沒有在拍，解讀每月偵測數時要一起看
    p.none.muted(v-if="!rows.length") 這個條件下沒有調查努力量。
    template(v-else)
      .row(v-for="r in rows" :key="r.d.id")
        span.name(:title="name(r.d)") {{ name(r.d) }}
        span.track
          span.bar(v-for="(bar, i) in r.bars" :key="bar.a" :style="{ left: `${pct(bar.a)}%`, width: `max(3px, ${pct(bar.b) - pct(bar.a)}%)` }" :title="`${r.d.cameraDays} 台日`")
            template(v-if="i === 0") {{ r.d.cameraDays }} 台日
      .row.ticks
        span
        span.scale
          span(v-for="t in ticks" :key="t") {{ t }}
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
.axis {
  display: flex;
  justify-content: space-between;
  font-size: 0.9rem;
  color: var(--muted);
  margin-bottom: 4px;
}
.row {
  display: grid;
  grid-template-columns: minmax(5rem, 10rem) minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  margin-bottom: 5px;
}
.name {
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 1rem;
}
.track {
  position: relative;
  height: 18px;
  background: var(--line);
  border-radius: 4px;
  overflow: hidden;
}
.bar {
  position: absolute;
  top: 0;
  bottom: 0;
  background: var(--chart);
  border-radius: 4px;
  color: var(--accent-text); /* white on the dark light-theme green, near-black on the light dark-theme green */
  font-size: 0.9rem;
  line-height: 18px;
  padding-left: 6px;
  white-space: nowrap;
  overflow: hidden;
}
.scale {
  min-width: 0;
  gap: 4px;
  overflow: hidden;
  display: flex;
  justify-content: space-between;
  font-size: 0.9rem;
  color: var(--muted);
}
@media (max-width: 600px) {
  /* six dates do not fit a phone: show every other one */
  .scale > span:nth-child(even) {
    display: none;
  }
}
</style>
