<script setup lang="ts">
// Plays one file. With its event (the files page) it uses the tagging player — control bar, speed, frame stepping,
// screenshots — plus the floating stars / note / backup tools; previous / next go to the neighbours in `list` (the files
// list on screen), not to the event's other clips. Without an event (a search hit) it falls back to a plain video with a
// quality switch.
import { computed, onMounted, ref } from "vue";
import { api, type EventRow, type PlayableMedia, type Species } from "@/api";
import { formatBytes } from "@/lib/format";
import ClipTools from "./tag-panel/ClipTools.vue";
import EventPlayer from "./tag-panel/EventPlayer.vue";

const props = defineProps<{
  media: PlayableMedia;
  /** The event the file belongs to: when given, the tagging player is used. */
  event?: EventRow | null;
  species?: Species[];
  /** No edit rights, or the batch is archived. */
  readonly?: boolean;
  /** The files list on screen, in order: previous / next step through it. */
  list?: PlayableMedia[];
}>();
const emit = defineEmits<{ close: []; changed: []; select: [media: PlayableMedia] }>();

const dlg = ref<HTMLDialogElement | null>(null);
onMounted(() => dlg.value?.showModal());

// ---- event mode
const player = ref<InstanceType<typeof EventPlayer> | null>(null);
/** This file alone, as a one-clip event of the player: its source state resets per file, and no strip of siblings. */
const single = computed<EventRow | null>(() => {
  const ev = props.event;
  const clip = ev?.media.find((m) => m.id === props.media.id);
  return ev && clip ? { ...ev, id: `${ev.id}:${clip.id}`, media: [clip] } : null;
});
const current = computed(() => single.value?.media[0] ?? null);
const title = computed(() => current.value?.filename ?? props.media.originalFilename);
const busy = ref(false);
const error = ref<string | null>(null);
function step(direction: -1 | 1) {
  const list = props.list ?? [];
  const at = list.findIndex((m) => m.id === props.media.id);
  if (at < 0 || list.length < 2) return;
  emit("select", list[(at + direction + list.length) % list.length]!);
}

async function save(job: () => Promise<unknown>) {
  if (busy.value || props.readonly) return;
  busy.value = true;
  error.value = null;
  try {
    await job();
    emit("changed");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const setRating = (n: number | null) => current.value && save(() => api.annotateMedia(current.value!.id, { rating: n }));
const setNote = (text: string | null) => current.value && save(() => api.annotateMedia(current.value!.id, { note: text }));
function toggleKeep() {
  const ev = props.event;
  if (ev) void save(() => api.setKeepBackup(ev.id, !ev.keepBackup));
}
/** K marks the event for backup, like on the tagging page (not while typing a note). */
function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (e.key.toLowerCase() !== "k" || e.ctrlKey || e.metaKey || e.altKey || t.closest("textarea, input")) return;
  e.preventDefault();
  toggleKeep();
}

// ---- plain mode: prefer the 720p browsing copy; fall back to the original while it is still being made
const wantOriginal = ref(false);
const useProxy = computed(() => props.media.hasProxy && !wantOriginal.value);
const src = computed(() => (useProxy.value ? api.proxyUrl(props.media.id) : api.streamUrl(props.media.id)));
const downloadId = computed(() => current.value?.id ?? props.media.id);
</script>

<template lang="pug">
  dialog(ref="dlg" @close="emit('close')" @click.self="dlg?.close()" @keydown="single && onKey($event)")
    header
      strong {{ title }}
      button(@click="dlg?.close()") 關閉
    template(v-if="single")
      EventPlayer(ref="player" :event="single" external @move="step")
        template(#overlay)
          ClipTools(
            :clip="current"
            :event="single"
            :species="species ?? []"
            :busy="busy"
            :readonly="readonly"
            @rate="setRating"
            @note="setNote"
            @toggle-keep="toggleKeep"
            @open-change="(open) => (open ? player?.hold() : player?.release())"
          )
      p.err(v-if="error" role="alert") {{ error }}
      .bar
        span.muted(v-if="readonly") 唯讀：沒有編輯權限，或批次已歸檔。
        span(v-else)
        a(:href="api.streamUrl(downloadId)" :download="title") 下載原始檔
    template(v-else)
      video(:key="src" :src="src" crossorigin="anonymous" controls autoplay preload="metadata")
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
  max-height: 96dvh; /* never taller than the screen: the dialog scrolls, the close button stays reachable */
  overflow-y: auto;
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
  position: sticky;
  top: -16px; /* cancels the dialog padding so the title and 關閉 stay in view while scrolling */
  z-index: 1;
  background: var(--surface);
  padding: 16px 0 8px;
  margin: -16px 0 4px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
video {
  width: 100%;
  /* leave room for the title, the quality / download row and the note, so none of them is pushed off a short screen */
  max-height: max(12rem, calc(100dvh - 12rem));
  background: #000;
  border-radius: 6px;
}
/* the tagging player is 16:9 by width: on a short screen cap the picture so its control bar and the buttons below stay in view */
dialog :deep(.stage) {
  max-height: max(10rem, calc(100dvh - 15rem));
}
.err {
  margin: 8px 0 0;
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
@media (max-width: 600px) {
  dialog {
    width: 100vw;
    max-width: 100vw;
    padding: 12px;
  }
  header {
    top: -12px;
    padding-top: 12px;
    margin-top: -12px;
  }
}
</style>
