<script setup lang="ts">
// 整份預覽: the page a reader gets, drawn by the same code as the public viewer (charts can be enlarged, the table sorted).
// Here the blocks can also be moved and removed; their content is edited on the other tabs.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { ApiError, api, type ReportDetail } from "@/api";
import { toast } from "@/lib/toast";
import "@ctm/report-view/report.css";

const props = defineProps<{ report: ReportDetail; /** changes whenever the saved report changes */ version: string }>();
const emit = defineEmits<{ changed: [chartKeys?: string[]] }>();
const box = ref<HTMLElement | null>(null);
const error = ref<string | null>(null);
const loading = ref(true);
const busy = ref(false);
const keys = ref<string[]>([]);
const hidden = ref<string[]>([]);

const label = (key: string) =>
  key === "text" ? "摘要與重點發現" : key === "media" ? "精選影像" : (props.report.chartCatalog.find((c) => c.key === key)?.label ?? key);
/** Everything that was taken off the page and can be put back. */
const removed = computed(() => [
  ...hidden.value,
  ...(keys.value.length || hidden.value.length ? props.report.chartCatalog.map((c) => c.key).filter((k) => !props.report.chartKeys.includes(k)) : []),
]);

let latest = 0;
async function draw() {
  const el = box.value;
  if (!el) return;
  const mine = ++latest;
  loading.value = true;
  try {
    const id = props.report.id;
    const got = await api.reportViewerPreview(id);
    const { renderReport } = await import("@ctm/report-view");
    if (mine !== latest) return;
    error.value = null;
    const theme = document.documentElement.dataset.theme;
    if (theme) el.setAttribute("data-theme", theme);
    else el.removeAttribute("data-theme");
    keys.value = got.sections.map((s) => s.key);
    hidden.value = got.hidden;
    renderReport(el, got.payload, { thumbUrl: (n) => `/api/reports/${id}/viewer/thumb/${n}`, sections: got.sections });
    addTools(el);
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 422 ? "內容有問題，暫時無法預覽。" : (e as Error).message;
  } finally {
    if (mine === latest) loading.value = false;
  }
}

function addTools(el: HTMLElement) {
  el.querySelectorAll<HTMLElement>("[data-block]").forEach((block, i) => {
    const key = block.dataset.block!;
    const bar = document.createElement("div");
    bar.className = "block-tools";
    const button = (text: string, name: string, off: boolean, run: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = `${name}：${label(key)}`;
      b.setAttribute("aria-label", b.title);
      b.disabled = off;
      b.dataset.act = `${name}:${key}`;
      b.addEventListener("click", run);
      bar.append(b);
    };
    button("↑", "上移", i === 0, () => move(key, -1));
    button("↓", "下移", i === keys.value.length - 1, () => move(key, 1));
    button("移除", "移除", false, () => remove(key));
    block.prepend(bar);
  });
}

async function save(patch: Parameters<typeof api.updateReport>[1], focus?: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    const saved = await api.updateReport(props.report.id, patch);
    // the parent bumps `version`, which draws the page again
    emit("changed", patch.charts ? (saved.chartKeys ?? patch.charts) : undefined);
    if (focus) {
      await nextTick();
      // once redrawn, keep the keyboard on the button that was used
      const stop = watch(loading, (on) => {
        if (on) return;
        stop();
        const b = box.value?.querySelector<HTMLButtonElement>(`[data-act="${focus}"]`);
        b?.focus({ preventScroll: true });
        b?.scrollIntoView({ block: "nearest" });
      });
    }
  } catch (e) {
    toast((e as Error).message, "error");
  } finally {
    busy.value = false;
  }
}

function move(key: string, by: -1 | 1) {
  const order = [...keys.value];
  const at = order.indexOf(key);
  const to = at + by;
  if (at < 0 || to < 0 || to >= order.length) return;
  [order[at], order[to]] = [order[to]!, order[at]!];
  void save({ layout: { order, hidden: hidden.value } }, `${by < 0 ? "上移" : "下移"}:${key}`);
}
/** Text and media are hidden; a chart is taken out of the report's charts (the same switch as on the 圖表 tab). */
const isChart = (key: string) => key !== "text" && key !== "media";
function remove(key: string) {
  const order = [...keys.value];
  void save(isChart(key)
    ? { charts: props.report.chartKeys.filter((k) => k !== key), layout: { order, hidden: hidden.value } }
    : { layout: { order, hidden: [...hidden.value, key] } });
}
/** The order is sent without it, so it comes back where it usually sits. */
function restore(key: string) {
  const order = [...keys.value];
  void save(isChart(key)
    ? { charts: [...props.report.chartKeys, key], layout: { order, hidden: hidden.value } }
    : { layout: { order, hidden: hidden.value.filter((k) => k !== key) } });
}

onMounted(draw);
watch(() => [props.report.id, props.version], draw);
</script>

<template lang="pug">
.preview
  p.muted.small 讀者看到的樣子（已儲存的內容）。每個區塊右上角可調整順序或移除；內容請到前面的分頁編輯。
  p.muted(v-if="loading && !box?.hasChildNodes()") 載入中…
  p.failure(v-if="error" role="alert") {{ error }}
  .removed(v-if="removed.length")
    span.muted.small 未顯示的區塊
    button(v-for="key in removed" :key="key" type="button" :disabled="busy" @click="restore(key)") ＋ {{ label(key) }}
  .rv.frame(ref="box" :aria-busy="busy || loading")
</template>

<style scoped>
.preview { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
p { margin: 0; }
.failure { color: var(--danger); }
.removed { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.frame { border: 1px solid var(--line, color-mix(in srgb, currentColor 18%, transparent)); border-radius: 8px; background: var(--bg); color: var(--ink); overflow: hidden; }
.frame :deep(.rv-doc) { padding: 1.5rem 1rem 2rem; }
.frame :deep(.rv-block) { border: 1px dashed var(--line); border-radius: 8px; padding: 0 .75rem .75rem; }
.frame :deep(.rv-block .rv-prose h2:first-child) { border-top: 0; margin-top: 0; padding-top: 0; }
.frame :deep(.block-tools) { display: flex; justify-content: flex-end; gap: 4px; padding-top: .5rem; }
.frame :deep(.block-tools button) { padding: 2px 10px; font-size: .875rem; }
</style>
