<script setup lang="ts">
// Preview of one event: every file with its real name, time, stars and note. Closing returns the focus to the card
// that opened it; the filters and the position behind it are never touched, because this is only a layer on top.
import { NButton, NModal } from "naive-ui";
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { type EventCard, type EventCardFile, type SearchFilters, api } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import { fileCountLabel } from "@/lib/eventCards";
import { formatDuration, formatInstant } from "@/lib/format";

const props = defineProps<{ card: EventCard | null; canTag: boolean; projectId: string; filters: SearchFilters }>();
const emit = defineEmits<{ close: []; play: [file: EventCardFile]; tag: [card: EventCard] }>();

// The files come a page at a time (50), starting on the page that holds the first file the search hit. A long event
// is read forwards with 載入更多, and backwards with 載入前面的檔案 when the first page shown is not the first page.
const PAGE = 50;
const files = ref<EventCardFile[]>([]);
const first = ref(0); // index of the first file held
const total = ref(0);
const loading = ref(false);
const failed = ref<string | null>(null);
let ticket = 0;
async function fetchPage(at: number, focus?: string) {
  const card = props.card;
  if (!card) return null;
  const mine = ++ticket;
  loading.value = true;
  failed.value = null;
  try {
    const r = await api.eventFiles(props.projectId, card.id, props.filters, at, PAGE, focus);
    return mine === ticket ? r : null;
  } catch (e) {
    if (mine === ticket) failed.value = (e as Error).message;
    return null;
  } finally {
    if (mine === ticket) loading.value = false;
  }
}
watch(
  () => props.card?.id,
  async (id) => {
    ticket++;
    files.value = [];
    total.value = 0;
    first.value = 0;
    if (!id) return;
    const r = await fetchPage(0, props.card?.firstHitId ?? undefined);
    if (!r) return;
    files.value = r.items;
    first.value = r.offset;
    total.value = r.total;
    await nextTick();
    document.querySelector(".pv__file--hit")?.scrollIntoView({ block: "center" }); // the file the search hit, when it is not on top
  },
  { immediate: true },
);
async function more() {
  const r = await fetchPage(first.value + files.value.length);
  if (!r) return;
  files.value = [...files.value, ...r.items];
  total.value = r.total;
}
async function before() {
  const at = Math.max(0, first.value - PAGE);
  const r = await fetchPage(at);
  if (!r) return;
  files.value = [...r.items.slice(0, first.value - at), ...files.value];
  first.value = at;
  total.value = r.total;
}

// Esc closes one layer at a time. The player opened from here is a native <dialog> on top of this modal: the first Esc
// belongs to it (the browser closes it), so this modal only answers when nothing is open above it. Naive's own Esc
// handling is switched off for that reason and replaced by this one.
function onEsc(e: KeyboardEvent) {
  if (e.key !== "Escape" || !props.card || e.defaultPrevented || e.isComposing) return;
  if (document.querySelector("dialog[open]") || document.fullscreenElement) return; // the layer above takes this one
  e.preventDefault();
  emit("close");
}
onMounted(() => document.addEventListener("keydown", onEsc));
onBeforeUnmount(() => document.removeEventListener("keydown", onEsc));
</script>

<template>
  <NModal
    :show="!!card"
    preset="card"
    :title="card ? `事件 · ${card.cameraName}${card.locationName ? ` · ${card.locationName}` : ''}` : ''"
    :style="{ width: 'min(720px, 96vw)' }"
    :auto-focus="true"
    :trap-focus="true"
    :close-on-esc="false"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <template v-if="card">
      <p class="muted pv__sum">
        {{ formatInstant(card.startAt, card.timezone) }} · {{ fileCountLabel(card) }}<template v-if="card.batchName"> · 批次 {{ card.batchName }}</template>
        <template v-if="card.archived"> · 已歸檔（只能預覽）</template>
      </p>
      <ul class="pv__files" aria-label="事件內的檔案">
        <li v-for="f in files" :key="f.id" :class="{ 'pv__file--hit': f.matched }">
          <button type="button" class="pv__thumb" :aria-label="`播放 ${f.originalFilename}`" @click="emit('play', f)">
            <img v-if="f.hasThumb" :src="api.thumbUrl(f.id)" alt="" loading="lazy" />
            <span v-else class="muted small">處理中</span>
          </button>
          <div class="pv__info">
            <strong class="pv__name">{{ f.originalFilename }}</strong>
            <span class="muted small">{{ formatInstant(f.takenAt, card.timezone) }}<template v-if="f.durationSec"> · {{ formatDuration(f.durationSec) }}</template></span>
            <StarRating v-if="f.rating" :model-value="f.rating" readonly />
            <span v-if="f.note" class="small pv__note">{{ f.note }}</span>
          </div>
        </li>
      </ul>
      <p v-if="failed" class="err" role="alert">{{ failed }}</p>
      <p v-if="loading && !files.length" class="muted small">載入中…</p>
      <div class="pv__more">
        <NButton v-if="first > 0" size="small" :disabled="loading" @click="before">載入前面的檔案（還有 {{ first }} 個）</NButton>
        <NButton v-if="first + files.length < total" size="small" :disabled="loading" @click="more">載入更多（還有 {{ total - first - files.length }} 個）</NButton>
      </div>
      <p v-if="total" class="muted small">第 {{ first + 1 }}–{{ first + files.length }} 個，共 {{ total }} 個檔案</p>
    </template>
    <template #footer>
      <div class="pv__foot">
        <NButton @click="emit('close')">關閉</NButton>
        <NButton v-if="card && canTag && !card.archived" type="primary" @click="emit('tag', card)">標記這個事件</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.pv__sum {
  margin: 0 0 10px;
}
.pv__files {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  max-height: 55vh;
  overflow: auto;
}
.pv__files li {
  display: flex;
  gap: 10px;
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
}
.pv__file--hit {
  border-color: var(--ui-accent) !important;
}
.pv__thumb {
  flex: none;
  width: 120px;
  aspect-ratio: 16 / 9;
  padding: 0;
  border: none;
  background: #000;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 6px;
}
.pv__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pv__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.pv__name {
  word-break: break-all;
}
.small {
  font-size: 0.9rem;
}
.pv__more {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0 0;
}
.pv__foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
</style>
