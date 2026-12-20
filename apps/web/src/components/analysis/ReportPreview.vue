<script setup lang="ts">
// 整份預覽: the page a reader gets, drawn by the same code as the public viewer (charts can be enlarged, the table sorted).
import { onMounted, ref, watch } from "vue";
import { ApiError, api } from "@/api";
import "@ctm/report-view/report.css";

const props = defineProps<{ reportId: string; /** changes whenever the saved report changes */ version: string }>();
const box = ref<HTMLElement | null>(null);
const error = ref<string | null>(null);
const loading = ref(true);

async function draw() {
  const el = box.value;
  if (!el) return;
  loading.value = true;
  try {
    const { payload } = await api.reportViewerPreview(props.reportId);
    const { renderReport } = await import("@ctm/report-view");
    error.value = null;
    const theme = document.documentElement.dataset.theme;
    if (theme) el.setAttribute("data-theme", theme);
    else el.removeAttribute("data-theme");
    renderReport(el, payload, { thumbUrl: (n) => `/api/reports/${props.reportId}/viewer/thumb/${n}` });
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 422 ? "內容有問題，暫時無法預覽。" : (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(draw);
watch(() => [props.reportId, props.version], draw);
</script>

<template lang="pug">
.preview
  p.muted.small 讀者看到的樣子（已儲存的內容）。圖表可放大，物種表可排序。
  p.muted(v-if="loading && !box?.hasChildNodes()") 載入中…
  p.failure(v-if="error" role="alert") {{ error }}
  .rv.frame(ref="box")
</template>

<style scoped>
.preview { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
p { margin: 0; }
.failure { color: var(--danger); }
.frame { border: 1px solid var(--line, color-mix(in srgb, currentColor 18%, transparent)); border-radius: 8px; background: var(--bg); color: var(--ink); overflow: hidden; }
.frame :deep(.rv-doc) { padding: 1.5rem 1rem 2rem; }
</style>
