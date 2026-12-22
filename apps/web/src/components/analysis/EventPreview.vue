<script setup lang="ts">
// Preview of one event: every file with its real name, time, stars and note. Closing returns the focus to the card
// that opened it; the filters and the position behind it are never touched, because this is only a layer on top.
import { NButton, NModal } from "naive-ui";
import { type EventCard, type EventCardFile, api } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import { fileCountLabel } from "@/lib/eventCards";
import { formatDuration, formatInstant } from "@/lib/format";

defineProps<{ card: EventCard | null; canTag: boolean }>();
const emit = defineEmits<{ close: []; play: [file: EventCardFile]; tag: [card: EventCard] }>();
</script>

<template>
  <NModal
    :show="!!card"
    preset="card"
    :title="card ? `事件 · ${card.cameraName}${card.locationName ? ` · ${card.locationName}` : ''}` : ''"
    :style="{ width: 'min(720px, 96vw)' }"
    :auto-focus="true"
    :trap-focus="true"
    @update:show="(v: boolean) => !v && emit('close')"
    @esc="emit('close')"
  >
    <template v-if="card">
      <p class="muted pv__sum">
        {{ formatInstant(card.startAt, card.timezone) }} · {{ fileCountLabel(card) }}<template v-if="card.batchName"> · 批次 {{ card.batchName }}</template>
        <template v-if="card.archived"> · 已歸檔（只能預覽）</template>
      </p>
      <ul class="pv__files" aria-label="事件內的檔案">
        <li v-for="f in card.files" :key="f.id" :class="{ 'pv__file--hit': f.matched }">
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
      <p v-if="card.moreFiles" class="muted small">還有 {{ card.moreFiles }} 個檔案沒有列出。</p>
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
  font-size: 0.8rem;
}
.pv__foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
</style>
