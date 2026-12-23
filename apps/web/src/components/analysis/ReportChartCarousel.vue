<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import type { ReportChartOption } from "@/api";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const props = defineProps<{
  options: ReportChartOption[];
  modelValue: string;
  editable: boolean;
  included: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [key: string]; toggle: [event: Event] }>();
const chartSelectOptions = computed(() => props.options.map((o) => ({ value: o.key, label: o.label })));
const index = computed(() => props.options.findIndex((option) => option.key === props.modelValue));

function goTo(position: number) {
  const option = props.options[position];
  if (option) emit("update:modelValue", option.key);
}

function onKey(e: KeyboardEvent) {
  if (e.target !== e.currentTarget) return;
  const positions: Record<string, number> = {
    ArrowLeft: index.value - 1,
    ArrowRight: index.value + 1,
    Home: 0,
    End: props.options.length - 1,
  };
  if (!Object.hasOwn(positions, e.key)) return;
  e.preventDefault();
  goTo(positions[e.key]!);
}

let gesture: { id: number; x: number; y: number } | undefined;
function onPointerDown(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || props.options.length < 2) return;
  const target = e.target as Element;
  if (target.closest("button, select, input, label, a")) return;
  const scroll = target.closest("[data-chart-scroll]");
  // A wide chart/table keeps its native horizontal scroll. The position row is still swipeable.
  if (scroll && scroll.scrollWidth > scroll.clientWidth) return;
  if (e.pointerType === "mouse" && target.closest("table")) return;
  gesture = { id: e.pointerId, x: e.clientX, y: e.clientY };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function clearGesture(e: PointerEvent) {
  if (gesture?.id === e.pointerId) gesture = undefined;
}

function onPointerUp(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return;
  const dx = e.clientX - gesture.x;
  const dy = e.clientY - gesture.y;
  clearGesture(e);
  if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.4) return;
  goTo(index.value + (dx < 0 ? 1 : -1));
}
</script>

<template lang="pug">
  section.chart-carousel(
    aria-label="圖表輪播"
    aria-roledescription="輪播"
    tabindex="0"
    @keydown="onKey"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointercancel="clearGesture"
    @lostpointercapture="clearGesture"
  )
    .carousel-tools
      label.chart-jump
        span 檢視圖表
        UiSelect(:model-value="modelValue" label="檢視圖表" :options="chartSelectOptions" @update:model-value="emit('update:modelValue', $event)")
      .carousel-controls
        button(type="button" :disabled="index <= 0" @click="goTo(index - 1)") ‹ 上一張
        span.carousel-position.muted(role="status" :aria-label="'第 ' + (index + 1) + ' 張，共 ' + options.length + ' 張，' + options[index]?.label") {{ index + 1 }} / {{ options.length }}
        button(type="button" :disabled="index >= options.length - 1" @click="goTo(index + 1)") 下一張 ›
    .carousel-selection
      label.chart-inclusion(v-if="editable")
        input(type="checkbox" :checked="included" :disabled="busy" @change="emit('toggle', $event)")
        | 納入報告
      span.muted.swipe-hint(v-if="options.length > 1") ← 左右滑動切換 →
    .carousel-slide(:key="modelValue" :class="{ 'table-slide': modelValue === 'speciesTable' }")
      slot
</template>

<style scoped>
.chart-carousel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  container: report-carousel / inline-size;
}
.carousel-tools, .carousel-controls, .carousel-selection, .chart-jump, .chart-inclusion {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.carousel-tools, .carousel-selection { justify-content: space-between; gap: 8px 12px; }
.chart-jump { font-size: 1rem; min-width: 0; max-width: 100%; }
.chart-jump select { min-width: 0; max-width: 100%; }
.chart-inclusion { padding-block: 4px; }
.chart-inclusion input { accent-color: var(--accent); }
.carousel-position, .swipe-hint { font-size: 0.93rem; }
.carousel-position { font-variant-numeric: tabular-nums; }
.carousel-selection, .carousel-position { touch-action: pan-y pinch-zoom; }
.swipe-hint, .carousel-position, .carousel-slide :deep(svg) { user-select: none; }
.carousel-slide { min-width: 0; }
/* Use swipe inside the content when it fits. Narrow charts and tables keep their own scrolling. */
@container report-carousel (min-width: 560px) {
  .carousel-slide :deep([data-chart-scroll]) { touch-action: pan-y pinch-zoom; }
}
@container report-carousel (min-width: 506px) {
  .table-slide :deep([data-chart-scroll]) { touch-action: pan-y pinch-zoom; }
}
@container report-carousel (max-width: 420px) {
  .chart-jump { width: 100%; }
  .chart-jump select { flex: 1; }
}
</style>
