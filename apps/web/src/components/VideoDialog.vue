<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, type PlayableMedia } from "../api";
import { formatBytes } from "../format";

const props = defineProps<{ media: PlayableMedia }>();
const emit = defineEmits<{ close: [] }>();

const dlg = ref<HTMLDialogElement | null>(null);
onMounted(() => dlg.value?.showModal());

// Prefer the 720p browsing copy; fall back to the original while it is still being made.
const wantOriginal = ref(false);
const useProxy = computed(() => props.media.hasProxy && !wantOriginal.value);
const src = computed(() => (useProxy.value ? api.proxyUrl(props.media.id) : api.streamUrl(props.media.id)));
</script>

<template>
  <dialog ref="dlg" @close="emit('close')" @click.self="dlg?.close()">
    <header>
      <strong>{{ media.originalFilename }}</strong>
      <button @click="dlg?.close()">關閉</button>
    </header>

    <video :key="src" :src="src" controls autoplay preload="metadata" />

    <div class="bar">
      <template v-if="media.hasProxy">
        <div class="seg" role="group" aria-label="畫質">
          <button :class="{ on: !wantOriginal }" :aria-pressed="!wantOriginal" @click="wantOriginal = false">
            瀏覽版 {{ media.proxyHeight }}p
            <span v-if="media.proxySizeBytes" class="muted">· {{ formatBytes(media.proxySizeBytes) }}</span>
          </button>
          <button :class="{ on: wantOriginal }" :aria-pressed="wantOriginal" @click="wantOriginal = true">
            原始檔 {{ media.height }}p <span class="muted">· {{ formatBytes(media.sizeBytes) }}</span>
          </button>
        </div>
      </template>
      <span v-else class="muted">
        {{ media.status === "FAILED" ? "瀏覽版轉檔失敗，目前播放原始檔。" : "瀏覽版還在處理中，目前播放原始檔（檔案較大，載入可能較慢）。" }}
      </span>
      <a :href="api.streamUrl(media.id)" :download="media.originalFilename">下載原始檔</a>
    </div>

    <p class="muted note">畫面下方燒錄的日期時間是相機內建時鐘；若與實際不符，請用「校正時間」。</p>
  </dialog>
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
