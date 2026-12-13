<script setup lang="ts">
// Horizontal bars: independent detections per species (the same chart the report has).
import { computed } from "vue";
import type { ProjectStats } from "@/api";
import { METRIC_TEXT, type Metric, abundance } from "@/lib/analysis/metric";

const props = defineProps<{ species: ProjectStats["species"]; cameraDays: number; metric: Metric }>();

const rows = computed(() => props.species);
const max = computed(() => Math.max(1, ...rows.value.map((r) => r.detections)));
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 各物種獨立偵測次數
      span.muted.small 長條越長代表越常被拍到，數字後為 {{ METRIC_TEXT[metric].short }}（{{ METRIC_TEXT[metric].unit }}）
    p.none.muted(v-if="!rows.length") 這個條件下還沒有已標記的動物紀錄。
    template(v-else)
      ul
        li(v-for="(r, i) in rows" :key="r.speciesId ?? '__none__'")
          span.name(:title="r.name") {{ r.name }}
          span.track
            span.fill(:class="{ top: i === 0 }" :style="{ width: `${(r.detections / max) * 100}%` }")
          span.val
            | {{ r.detections.toLocaleString("en-US") }} 次
            span.idx  {{ METRIC_TEXT[metric].short }} {{ abundance(metric, r.detections, cameraDays) ?? "—" }}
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
  gap: 8px;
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
  grid-template-columns: 8rem 1fr 10rem;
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
  min-width: 2px;
  background: var(--chart);
  border-radius: 4px;
}
.fill.top {
  background: #e08a2b;
}
.idx {
  margin-left: 0.75em;
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--muted);
}
.val {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  font-size: 0.9rem;
}
</style>
