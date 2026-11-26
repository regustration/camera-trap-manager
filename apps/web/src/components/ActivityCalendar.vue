<script setup lang="ts">
// A year of days as a grid of squares, darker = busier (like the contribution graph on GitHub).
import { computed } from "vue";
import { buildCalendar, level } from "../calendar";

const props = defineProps<{
  counts: Record<string, number>;
  endDay: string;
  days: number;
  /** What one count is, for the tooltip: "筆標記". */
  unit: string;
}>();

const CELL = 12;
const GAP = 3;
const LEFT = 26;
const TOP = 16;
const STEP = CELL + GAP;

const cal = computed(() => buildCalendar(props.counts, props.endDay, props.days));
const width = computed(() => LEFT + cal.value.weeks.length * STEP);
const height = TOP + 7 * STEP;
</script>

<template>
  <div class="cal">
    <div class="scroll">
      <svg
        :viewBox="`0 0 ${width} ${height}`"
        :width="width"
        :height="height"
        role="img"
        :aria-label="`過去一年共 ${cal.total} ${unit}，分布在 ${cal.activeDays} 天`"
      >
        <text v-for="m in cal.months" :key="m.col" :x="LEFT + m.col * STEP" y="10" class="lbl">{{ m.label }}</text>
        <text v-for="(w, i) in ['日', '一', '二', '三', '四', '五', '六']" v-show="i % 2 === 1" :key="w" x="0" :y="TOP + i * STEP + CELL - 2" class="lbl">
          {{ w }}
        </text>
        <template v-for="(col, ci) in cal.weeks" :key="ci">
          <template v-for="(cell, ri) in col" :key="ri">
            <rect
              v-if="cell"
              :x="LEFT + ci * STEP"
              :y="TOP + ri * STEP"
              :width="CELL"
              :height="CELL"
              rx="2"
              :class="['cell', `l${level(cell.count, cal.max)}`, { today: cell.day === endDay }]"
            >
              <title>{{ cell.day }}：{{ cell.count }} {{ unit }}</title>
            </rect>
          </template>
        </template>
      </svg>
    </div>
    <div class="foot">
      <span class="muted">過去一年共 {{ cal.total }} {{ unit }}，{{ cal.activeDays }} 天有紀錄</span>
      <span class="legend" aria-hidden="true">
        少
        <svg v-for="l in 5" :key="l" width="12" height="12"><rect width="12" height="12" rx="2" :class="['cell', `l${l - 1}`]" /></svg>
        多
      </span>
    </div>
  </div>
</template>

<style scoped>
.scroll {
  overflow-x: auto;
  padding-bottom: 4px;
}
svg {
  display: block;
}
.lbl {
  font-size: 10px;
  fill: var(--muted);
}
.cell {
  fill: var(--line);
}
.cell.l1 {
  fill: color-mix(in srgb, var(--accent) 28%, var(--surface));
}
.cell.l2 {
  fill: color-mix(in srgb, var(--accent) 52%, var(--surface));
}
.cell.l3 {
  fill: color-mix(in srgb, var(--accent) 76%, var(--surface));
}
.cell.l4 {
  fill: var(--accent);
}
.cell.today {
  stroke: var(--text);
  stroke-width: 1.2;
}
.foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
  font-size: 0.85rem;
}
.legend {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--muted);
  font-size: 0.8rem;
}
</style>
