<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api, type PlayableMedia } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import { formatBytes } from "@/lib/format";

const props = defineProps<{
  media: PlayableMedia;
  /** Stars, note and backup mark of this file (the backup mark belongs to its event). Null = not editable here. */
  tools?: { eventId: string; rating: number | null; note: string | null; keepBackup: boolean; readonly: boolean } | null;
}>();
const emit = defineEmits<{ close: []; changed: [] }>();

// ---- stars, note and backup mark: the only place the files list lets a person set them
const rating = ref<number | null>(props.tools?.rating ?? null);
const note = ref(props.tools?.note ?? "");
const keep = ref(props.tools?.keepBackup ?? false);
const toolError = ref<string | null>(null);
const saving = ref(false);
watch(
  () => props.tools,
  (t) => {
    rating.value = t?.rating ?? null;
    keep.value = t?.keepBackup ?? false;
    if (!saving.value) note.value = t?.note ?? "";
  },
);
async function save(job: () => Promise<unknown>) {
  if (!props.tools || props.tools.readonly) return;
  saving.value = true;
  toolError.value = null;
  try {
    await job();
    emit("changed");
  } catch (e) {
    toolError.value = (e as Error).message;
    rating.value = props.tools.rating;
    keep.value = props.tools.keepBackup;
  } finally {
    saving.value = false;
  }
}
function setRating(n: number | null) {
  rating.value = n;
  void save(() => api.annotateMedia(props.media.id, { rating: n }));
}
function saveNote() {
  const text = note.value.trim();
  note.value = text;
  if (text !== (props.tools?.note ?? "")) void save(() => api.annotateMedia(props.media.id, { note: text || null }));
}
function toggleKeep() {
  if (!props.tools) return;
  keep.value = !keep.value;
  const want = keep.value;
  void save(() => api.setKeepBackup(props.tools!.eventId, want));
}

const dlg = ref<HTMLDialogElement | null>(null);
onMounted(() => dlg.value?.showModal());

// Prefer the 720p browsing copy; fall back to the original while it is still being made.
const wantOriginal = ref(false);
const useProxy = computed(() => props.media.hasProxy && !wantOriginal.value);
const src = computed(() => (useProxy.value ? api.proxyUrl(props.media.id) : api.streamUrl(props.media.id)));
</script>

<template lang="pug">
  dialog(ref="dlg" @close="emit('close')" @click.self="dlg?.close()")
    header
      strong {{ media.originalFilename }}
      button(@click="dlg?.close()") 關閉
    video(:key="src" :src="src" controls autoplay preload="metadata")
    .tools(v-if="tools" aria-label="星等、備註與備份")
      .tools-row
        StarRating(:model-value="rating" :readonly="tools.readonly" :disabled="saving" @update:model-value="setRating")
        button.keep(
          v-if="!tools.readonly || keep"
          type="button"
          :class="{ on: keep }"
          :aria-pressed="keep"
          :disabled="tools.readonly || saving"
          title="標記後，用 backup-videos 指令把這個事件的原始檔複製到備份資料夾"
          @click="toggleKeep"
        ) {{ keep ? "已標為需備份" : "標為需備份" }}
        span.muted(v-if="tools.readonly") 唯讀（沒有編輯權限，或批次已歸檔）
      textarea(
        v-model="note"
        maxlength="1000"
        :readonly="tools.readonly"
        aria-label="影片備註"
        placeholder="備註（可在搜尋頁用文字查詢）"
        @change="saveNote"
      )
      p.err(v-if="toolError" role="alert") {{ toolError }}
    .bar
      template(v-if="media.hasProxy")
        .seg(role="group" aria-label="畫質")
          button(:class="{ on: !wantOriginal }" :aria-pressed="!wantOriginal" @click="wantOriginal = false")
            | 瀏覽版 {{ media.proxyHeight }}p 
            span.muted(v-if="media.proxySizeBytes") · {{ formatBytes(media.proxySizeBytes) }}
          button(:class="{ on: wantOriginal }" :aria-pressed="wantOriginal" @click="wantOriginal = true")
            | 原始檔 {{ media.height }}p 
            span.muted · {{ formatBytes(media.sizeBytes) }}
      span.muted(v-else) {{ media.status === "FAILED" ? "瀏覽版轉檔失敗，目前播放原始檔。" : "瀏覽版還在處理中，目前播放原始檔（檔案較大，載入可能較慢）。" }}
      a(:href="api.streamUrl(media.id)" :download="media.originalFilename") 下載原始檔
    p.muted.note 畫面下方燒錄的日期時間是相機內建時鐘；若與實際不符，請用「校正時間」。
</template>

<style scoped>
dialog {
  width: min(960px, 94vw);
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  padding: 16px;
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.5);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
video {
  width: 100%;
  max-height: 70vh;
  background: #000;
  border-radius: 6px;
}
.tools {
  margin-top: 10px;
  display: grid;
  gap: 8px;
}
.tools-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.keep.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.tools textarea {
  box-sizing: border-box;
  width: 100%;
  height: 64px;
  resize: vertical;
}
.err {
  margin: 0;
  color: var(--danger);
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
}
.seg {
  display: inline-flex;
}
.seg button {
  border-radius: 0;
}
.seg button:first-child {
  border-radius: 6px 0 0 6px;
}
.seg button:last-child {
  border-radius: 0 6px 6px 0;
  border-left: none;
}
.seg button.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.seg button.on .muted {
  color: inherit; /* the muted grey vanishes on the green button */
  opacity: 0.85;
}
a {
  color: var(--accent);
}
.note {
  margin: 10px 0 0;
  font-size: 0.9rem;
}
</style>
