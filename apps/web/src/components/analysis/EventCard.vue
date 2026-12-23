<script setup lang="ts">
// One event as a card. The picture opens the preview, which is also where tagging the event starts.
import { computed } from "vue";
import { type EventCard, api } from "@/api";
import { BACKUP_LABEL, fileCountLabel } from "@/lib/eventCards";
import StarIcon from "@/components/shared/StarIcon.vue";
import ThumbLength from "@/components/shared/ThumbLength.vue";
import { formatInstant, formatInstantRange, summarizeObservations } from "@/lib/format";

const props = defineProps<{ card: EventCard }>();
const emit = defineEmits<{ preview: [card: EventCard, trigger: HTMLElement] }>();

/** One chip per species, as on the file thumbnails. */
const chips = computed(() => summarizeObservations(props.card.observations));
const when = computed(() => formatInstantRange(props.card.startAt, props.card.endAt, props.card.timezone));
// The card shows when the event began; how much footage it holds sits on the picture, as in the tagging list.
const startedAt = computed(() => formatInstant(props.card.startAt, props.card.timezone).replaceAll("-", "/"));
const stars = computed(() => Math.min(3, props.card.maxRating ?? 0));
const place = computed(() => `${props.card.cameraName}${props.card.locationName ? ` · ${props.card.locationName}` : ""}`);
</script>

<template>
  <article class="ecard">
    <button
      type="button"
      class="ecard__thumb"
      :aria-label="`預覽事件：${place}，${when}，${fileCountLabel(card)}`"
      @click="emit('preview', card, $event.currentTarget as HTMLElement)"
    >
      <img v-if="card.previewMediaId && card.previewHasThumb" :src="api.thumbUrl(card.previewMediaId)" alt="" loading="lazy" />
      <span v-else class="ecard__ph">處理中…</span>
      <span v-if="stars" class="ecard__stars" role="img" :aria-label="`最高 ${card.maxRating} 顆星`"><StarIcon v-for="n in stars" :key="n" /></span>
      <ThumbLength :files="card.fileCount" :seconds="card.durationSec" :files-label="fileCountLabel(card)" />
    </button>
    <div class="ecard__body">
      <div class="ecard__chips">
        <span v-for="c in chips" :key="c.key" class="chip" :class="c.type">{{ c.label }}</span>
        <span v-if="!card.tagged" class="chip none">未標記</span>
      </div>
      <div class="ecard__when mono">{{ startedAt }}</div>
      <div class="muted small">{{ place }}<template v-if="card.batchName"> · 批次 {{ card.batchName }}</template></div>
      <div v-if="card.backup || card.archived" class="ecard__foot">
        <span v-if="card.backup" class="muted small">{{ BACKUP_LABEL[card.backup] }}</span>
        <span v-if="card.archived" class="muted small">已歸檔</span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.ecard {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.ecard__thumb {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  padding: 0;
  border: none;
  border-radius: 0;
  background: #000;
  line-height: 0;
}
.ecard__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.ecard__ph {
  display: grid;
  place-items: center;
  height: 100%;
  font-size: 0.9rem;
  color: var(--muted);
}
/* bottom-left, like the rating on a file thumbnail */
.ecard__stars {
  position: absolute;
  left: 6px;
  bottom: 6px;
  display: flex;
  align-items: center;
  gap: 2px;
  height: calc(0.9rem * 1.3 + 2px);
  padding-inline: 7px;
  font-size: 0.9rem;
  color: var(--star);
  background: rgba(0, 0, 0, 0.68);
  border-radius: 4px;
}
.ecard__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px 10px;
}
.ecard__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.chip {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 0.9rem;
  background: var(--ok-bg);
  color: var(--ok);
  font-weight: 600;
}
.chip.blank,
.chip.human,
.chip.vehicle,
.chip.unknown,
.chip.unclassified {
  background: var(--corrected-bg);
  color: var(--corrected);
}
.chip.none {
  background: var(--suspect-bg);
  color: var(--suspect);
}
.small {
  font-size: 0.9rem;
}
.ecard__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}
</style>
