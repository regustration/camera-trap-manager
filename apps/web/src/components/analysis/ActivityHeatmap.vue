<script setup lang="ts">
// Heatmap: when each species is active (rows = species, columns = local hour). Colour is scaled per species so a
// rare species' pattern stays readable next to a common one (the same chart the report has).
import { computed } from "vue";
import type { ProjectStats } from "@/api";

const props = defineProps<{ species: ProjectStats["species"]; limit?: number }>();

const rows = computed(() =>
  props.species
    .filter((s) => s.hourly.length === 24 && s.hourly.some((v) => v > 0))
    .slice(0, props.limit ?? 8)
    .map((s) => {
      const max = Math.max(...s.hourly);
      return { key: s.speciesId ?? "__none__", name: s.name, peak: s.hourly.indexOf(max), cells: s.hourly.map((v) => ({ v, t: v / max })) };
    }),
);
const hh = (h: number) => String(h).padStart(2, "0");
</script>

<template lang="pug">
  figure.chart
    figcaption
      strong 各物種出沒時段
      span.muted.small 顏色越深，代表該物種越常在該時段出現（各物種以自己的最大值為準）
    p.none.muted(v-if="!rows.length") 這個條件下還沒有已標記的動物紀錄。
    .scroll(v-else)
      .heatmap__grid
        .corner 物種＼時段（當地時間，時）
        .hour(v-for="h in 24" :key="h") {{ (h - 1) % 3 === 0 ? hh(h - 1) : "" }}
        .peakh 高峰
        template(v-for="r in rows" :key="r.key")
          .name(:title="r.name") {{ r.name }}
          .cell(
            v-for="(c, h) in r.cells"
            :key="h"
            :class="{ zero: c.v === 0, dark: c.t > 0.55 }"
            :style="c.v ? { background: `color-mix(in srgb, var(--chart) ${Math.round(12 + c.t * 88)}%, transparent)` } : undefined"
            :title="`${r.name} ${hh(h)}:00　${c.v} 次獨立偵測`"
          ) {{ c.v || "" }}
          .peakv {{ hh(r.peak) }} 時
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
}
.heatmap__grid {
  display: grid;
  grid-template-columns: 9rem repeat(24, minmax(22px, 1fr)) 4.5rem;
  gap: 2px;
  min-width: 760px;
  align-items: center;
}
.corner,
.hour,
.peakh {
  font-size: 0.72rem;
  color: var(--muted);
  text-align: center;
}
.corner {
  text-align: right;
  padding-right: 8px;
}
.name {
  text-align: right;
  padding-right: 8px;
  font-size: 0.9rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cell {
  height: 26px;
  border-radius: 3px;
  display: grid;
  place-items: center;
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
}
.cell.zero {
  background: var(--line);
  opacity: 0.5;
}
.cell.dark {
  color: #fff;
}
.peakv {
  font-size: 0.82rem;
  font-weight: 600;
  color: #c9741a;
  padding-left: 8px;
}
</style>
