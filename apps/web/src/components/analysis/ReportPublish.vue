<script setup lang="ts">
// Publishing a report as a website, in the header next to 儲存變更. The page content is always made from the saved
// report (text, charts, featured files): there is nothing to write here, only publish, update, take down.
import { computed, onMounted, ref, watch } from "vue";
import { ApiError, api, type ReportDetail, type ReportViewerDetail } from "@/api";
import { askConfirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";

const props = defineProps<{ report: ReportDetail; isAdmin: boolean; dirty: boolean; /** changes whenever the saved report changes */ version: string }>();
const emit = defineEmits<{ changed: [] }>();

const detail = ref<ReportViewerDetail | null>(null);
const busy = ref(false);
const state = computed(() => detail.value?.state ?? null);
const errors = computed(() => detail.value?.issues.filter((i) => i.severity === "error") ?? []);
const stamp = new Intl.DateTimeFormat("zh-TW", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const block = computed(() => {
  if (!props.isAdmin) return "發佈會公開分享原始檔，只有專案管理員能執行。";
  if (props.dirty) return "請先儲存變更再發佈。";
  if (!detail.value) return "載入中…";
  if (errors.value.length) return `內容有問題：${errors.value[0]!.message}`;
  if (detail.value.goneItems) return "請先在「精選影像」移出已失效的檔案。";
  if (!props.report.shareReady && props.report.items.length) return "尚未設定 pCloud 分享，無法建立原始檔下載連結。";
  if (state.value?.published && detail.value.upToDate) return "目前內容已經是公開的版本。";
  return null;
});
const label = computed(() => (state.value?.published ? "發佈更新" : "發佈網站"));
const status = computed(() =>
  !state.value?.published ? "尚未發佈" : detail.value?.upToDate ? `已發佈 · 第 ${state.value.rev} 版` : "有未發佈的修改",
);

async function load() {
  try {
    detail.value = await api.reportViewer(props.report.id);
  } catch {
    detail.value = null;
  }
}
onMounted(load);
watch(() => [props.report.id, props.version], load);

async function act(run: () => Promise<unknown>, done: string) {
  busy.value = true;
  try {
    await run();
    await load();
    toast(done);
  } catch (e) {
    toast(e instanceof ApiError ? e.message : (e as Error).message, "error");
  } finally {
    busy.value = false;
  }
}
async function publish() {
  const first = !state.value?.published;
  const ok = await askConfirm({
    title: first ? "發佈報告網站？" : "發佈更新後的內容？",
    message: [
      first ? "任何拿到網址的人都能看到這份報告的文字、圖表、縮圖。" : "讀者會在約 1 分鐘內看到新版內容，網址不變。",
      `精選的 ${props.report.items.length} 個原始檔會建立 pCloud 公開下載連結（已建立的沿用）。`,
      "點位名稱（相機名稱與地點名稱）會顯示，座標不會。",
    ],
    confirmLabel: first ? "發佈" : "發佈更新",
  });
  if (ok) {
    await act(() => api.publishReportViewer(props.report.id), first ? "已發佈報告網站" : "已更新報告網站");
    emit("changed");
  }
}
async function unpublish() {
  const ok = await askConfirm({
    title: "撤下報告網站？",
    message: ["網址會立刻打不開，原始檔的 pCloud 下載連結也會撤銷。", "之後可以再發佈，會產生新的網址。"],
    confirmLabel: "撤下",
    danger: true,
  });
  if (ok) {
    await act(() => api.unpublishReportViewer(props.report.id), "已撤下報告網站");
    emit("changed");
  }
}
async function rotate() {
  const ok = await askConfirm({
    title: "更換網址？",
    message: ["舊網址會立刻失效，已經分享出去的連結都要重發。"],
    confirmLabel: "更換網址",
    danger: true,
  });
  if (ok) {
    await act(() => api.rotateReportViewer(props.report.id), "已更換網址");
    emit("changed");
  }
}
async function copyUrl() {
  if (!state.value?.url) return;
  try {
    await navigator.clipboard.writeText(state.value.url);
    toast("已複製網址");
  } catch {
    toast("無法複製，請手動選取網址", "error");
  }
}
</script>

<template lang="pug">
section.pub(aria-labelledby="pub-title")
  .head
    h3#pub-title 報告網站
    span.badge(:class="state?.published ? (detail?.upToDate ? 'ok' : 'stale') : 'off'") {{ status }}
  template(v-if="state?.published")
    .url(v-if="state.url")
      input(:value="state.url" readonly aria-label="報告網址" @focus="($event.target as HTMLInputElement).select()")
      button(type="button" @click="copyUrl") 複製
      a.btn(:href="state.url" target="_blank" rel="noopener noreferrer") 開啟 ↗
    p.muted.small(v-else) 尚未設定報告網站位址（.env 的 REPORT_VIEWER_URL），網址最後的代碼是 {{ state.token }}。
    p.muted.small(v-if="state.publishedAt") 第 {{ state.rev }} 版，{{ stamp.format(new Date(state.publishedAt)) }}
  p.muted.small(v-else) 發佈後，任何拿到網址的人都能看到。編輯中的內容不會外流，要按「發佈」才會更新。
  p.failure.small(v-if="detail && block && isAdmin && !(state?.published && detail.upToDate)") {{ block }}
  .actions
    button.primary(type="button" :disabled="busy || !!block" :title="block ?? ''" @click="publish") {{ busy ? "處理中…" : label }}
    template(v-if="state?.published && isAdmin")
      button(type="button" :disabled="busy" @click="rotate") 更換網址
      button.danger(type="button" :disabled="busy" @click="unpublish") 撤下
    span.muted.small(v-if="!isAdmin") 發佈會公開分享原始檔，只有專案管理員能執行。

</template>

<style scoped>
.pub { position: sticky; bottom: 0; z-index: var(--z-sticky); margin-top: 16px; display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-radius: 10px 10px 0 0; background: var(--surface); border: 1px solid var(--line); box-shadow: 0 -6px 16px #0000001f; min-width: 0; }
.head, .url, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.head { justify-content: space-between; }
h3 { margin: 0; font-size: 1rem; }
p { margin: 0; }
.small { font-size: 0.93rem; }
.failure { color: var(--danger); }
.badge { font-size: 0.9rem; padding: 2px 10px; border-radius: 999px; }
.badge.ok { color: var(--ok); background: var(--ok-bg); }
.badge.stale { color: var(--suspect); background: var(--suspect-bg); }
.badge.off { color: var(--muted, inherit); background: color-mix(in srgb, currentColor 10%, transparent); }
.url input { flex: 1 1 18rem; min-width: 0; }
.btn { display: inline-flex; align-items: center; }
</style>
