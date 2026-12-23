<script setup lang="ts">
// One event as a card. The picture opens the preview; 標記 (when allowed) goes to the tagging work for this event.
import { computed } from "vue";
import { type EventCard, api } from "@/api";
import { BACKUP_LABEL, fileCountLabel } from "@/lib/eventCards";
import StarIcon from "@/components/shared/StarIcon.vue";
import { formatDuration, formatInstant, formatInstantRange, summarizeObservations } from "@/lib/format";

const props = defineProps<{ card: EventCard; canTag: boolean }>();
const emit = defineEmits<{ preview: [card: EventCard, trigger: HTMLElement]; tag: [card: EventCard] }>();

/** One chip per species, as on the file thumbnails. */
const chips = computed(() => summarizeObservations(props.card.observations));
const when = computed(() => formatInstantRange(props.card.startAt, props.card.endAt, props.card.timezone));
// The card shows when the event began; how long it lasted sits on the picture, as on a file thumbnail.
const startedAt = computed(() => formatInstant(props.card.startAt, props.card.timezone).replaceAll("-", "/"));
const seconds = computed(() => Math.round((Date.parse(props.card.endAt) - Date.parse(props.card.startAt)) / 1000));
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
      <span v-if="seconds > 0" class="ecard__dur">{{ formatDuration(seconds) }}</span>
      <span v-if="card.fileCount > 1" class="ecard__count">{{ fileCountLabel(card) }}</span>
    </button>
    <div class="ecard__body">
      <div class="ecard__chips">
        <span v-for="c in chips" :key="c.key" class="chip" :class="c.type">{{ c.label }}</span>
        <span v-if="!card.tagged" class="chip none">未標記</span>
      </div>
      <div class="ecard__when mono">{{ startedAt }}</div>
      <div class="muted small">{{ place }}<template v-if="card.batchName"> · 批次 {{ card.batchName }}</template></div>
      <div class="ecard__foot">
        <span v-if="card.backup" class="muted small">{{ BACKUP_LABEL[card.backup] }}</span>
        <span v-if="card.archived" class="muted small">已歸檔</span>
        <button v-if="canTag && !card.archived" type="button" class="ecard__tag" @click="emit('tag', card)">標記</button>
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
  font-size: 0.8rem;
  color: var(--muted);
}
.ecard__stars,
.ecard__count {
  position: absolute;
  top: 6px;
  padding: 1px 7px;
  font-size: 0.78rem;
  line-height: 1.4;
  font-weight: 600;
  color: #fff;
  background: rgba(0, 0, 0, 0.68);
  border-radius: 4px;
}
.ecard__stars {
  /* bottom-left, like the rating on a file thumbnail */
  top: auto;
  bottom: 6px;
  left: 6px;
  display: flex;
  align-items: center;
  gap: 2px;
  height: calc(0.75rem * 1.3 + 2px);
  padding-block: 0;
  font-size: 0.75rem;
  color: var(--star);
}
.ecard__count {
  right: 6px;
}
/* bottom-right, level with the stars */
.ecard__dur {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 1px 6px;
  font-size: 0.75rem;
  line-height: 1.3;
  color: #fff;
  background: rgba(0, 0, 0, 0.7);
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
  font-size: 0.8rem;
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
  font-size: 0.8rem;
}
.ecard__foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}
.ecard__tag {
  margin-left: auto;
}
</style>
