<script setup lang="ts">
// Horizontal bars: abundance index of every camera site (already divided by its own effort, so sites compare fairly).
import { computed } from "vue";
import type { DeploymentStat } from "@/api";
import { METRIC_TEXT, type Metric, abundance } from "@/lib/analysis/metric";

const props = defineProps<{ deployments: DeploymentStat[]; metric: Metric }>();

const rows = computed(() =>
  props.deployments
    .map((d) => ({ d, v: abundance(props.metric, d.detections, d.cameraDays) }))
    .sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || a.d.cameraName.localeCompare(b.d.cameraName)),
);
const max = computed(() => Math.max(1e-9, ...rows.value.map((r) => r.v ?? 0)));
const name = (d: DeploymentStat) => `${d.cameraName}${d.locationName ? ` · ${d.locationName}` : ""}`;
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 各相機點位比較
      span.muted.small 各點位的 {{ METRIC_TEXT[metric].short }}（已除以各自的調查努力量，可直接比較）
    p.none.muted(v-if="!rows.length") 沒有相機點位。
    template(v-else)
      .axis
        span
        span {{ METRIC_TEXT[metric].short }}（{{ METRIC_TEXT[metric].unit }}）
      ul
        li(v-for="(r, i) in rows" :key="r.d.id")
          span.name(:title="name(r.d)") {{ name(r.d) }}
          span.track
            span.fill(:class="{ top: i === 0 && (r.v ?? 0) > 0 }" :style="{ width: `${((r.v ?? 0) / max) * 100}%` }")
          span.val {{ r.v ?? "—" }}
          span.sub {{ r.d.speciesCount }} 種 · {{ r.d.cameraDays }} 台日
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
  font-size: 0.75rem;
  color: var(--muted);
  margin-bottom: 4px;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}
li {
  display: grid;
  grid-template-columns: 10rem 1fr 3.5rem 9rem;
  gap: 8px;
  align-items: center;
}
.name {
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.9rem;
}
.track {
  height: 16px;
  background: var(--line);
  border-radius: 4px;
  overflow: hidden;
}
.fill {
  display: block;
  height: 100%;
  background: var(--chart);
  border-radius: 4px;
}
.fill.top {
  background: #e08a2b;
}
.val {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  font-size: 0.9rem;
}
.sub {
  color: var(--muted);
  font-size: 0.8rem;
  white-space: nowrap;
}
@media (max-width: 600px) {
  /* a phone: name, bar and value share a row; the small print goes underneath */
  li {
    grid-template-columns: minmax(4.5rem, 7rem) minmax(0, 1fr) 3rem;
  }
  .sub {
    grid-column: 1 / -1;
    text-align: right;
  }
}
</style>
