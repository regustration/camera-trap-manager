<script setup lang="ts">
// Floating tools in the bottom-left corner of the video: stars, a note and the "keep a backup" mark of the clip on
// screen. Collapsed it is one round button showing the current rating; opened it unfolds to the right, and the note
// field opens one step further. Picking (or clearing) a star folds it away again.
import { computed, ref, watch } from "vue";
import type { EventRow, Species } from "@/api";
import StarIcon from "@/components/shared/StarIcon.vue";
import StarRating from "@/components/shared/StarRating.vue";
import { rareSpeciesOn } from "@/lib/tagging/tagging";

const props = defineProps<{
  clip: EventRow["media"][number] | null;
  event: EventRow;
  species: Species[];
  busy: boolean;
  readonly?: boolean;
}>();
const emit = defineEmits<{ rate: [stars: number | null]; note: [text: string | null]; toggleKeep: []; openChange: [open: boolean] }>();

const open = ref(false);
const noteOpen = ref(false);
const note = ref("");
// every clip has its own rating and note: moving to another one starts folded
watch(
  () => props.clip?.id,
  () => {
    note.value = props.clip?.note ?? "";
    open.value = false;
    noteOpen.value = false;
  },
  { immediate: true },
);

// the video waits while the tools are open
watch(open, (v) => emit("openChange", v));

const rating = computed(() => props.clip?.rating ?? null);
const rareHere = computed(() => rareSpeciesOn(props.event, props.species));
const suggestBackup = computed(() => rareHere.value.length > 0 && !props.event.keepBackup);

function rate(n: number | null) {
  emit("rate", n);
  open.value = false;
  noteOpen.value = false;
}
function saveNote() {
  const text = note.value.trim();
  note.value = text;
  if (text !== (props.clip?.note ?? "")) emit("note", text || null);
}
function close() {
  saveNote();
  open.value = false;
  noteOpen.value = false;
}
</script>

<template lang="pug">
  //- the closed button and the opened panel share one spot; they cross-fade while the panel unrolls to the right
  .tools(:class="{ open }" @click.stop @dblclick.stop)
    button.fab(
      type="button"
      :class="{ rated: !!rating }"
      :inert="open"
      :aria-label="rating ? `影片星等：${rating} 星（展開）` : '影片星等、備註與備份（展開）'"
      :title="rating ? `${rating} 星` : '星等、備註、備份'"
      @click="open = true"
    )
      span.star(:class="{ on: !!rating }" aria-hidden="true")
        StarIcon
        b.num(v-if="rating") {{ rating }}
      i.dot(v-if="event.keepBackup" aria-hidden="true")
    .panel(role="group" aria-label="影片星等、備註與備份" :inert="!open")
      .inner
        .row
          StarRating.rate(:model-value="rating" :readonly="readonly" :disabled="!clip" @update:model-value="rate")
          button.ic(
            type="button"
            :class="{ on: noteOpen || !!clip?.note }"
            :aria-pressed="noteOpen"
            aria-label="備註"
            title="備註"
            @click="noteOpen = !noteOpen"
          )
            svg(viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
              //- a big T and a small t: the usual "text" icon
              path(d="M2.5 6.5h11M8 6.5V19")
              path(d="M14 12h7.5M17.5 9.5v7.2a1.8 1.8 0 0 0 1.8 1.8h.7")
          button.ic(
            v-if="!readonly || event.keepBackup"
            type="button"
            :class="{ on: event.keepBackup, hint: suggestBackup }"
            :aria-pressed="event.keepBackup"
            :disabled="busy || readonly"
            :aria-label="event.keepBackup ? '已標為需備份（取消）' : '標為需備份'"
            :title="suggestBackup ? `有稀有物種（${rareHere.join('、')}），建議備份（K）` : '標記後，用 backup-videos 指令把原始檔複製到備份資料夾（K）'"
            @click="emit('toggleKeep')"
          )
            //- a shield with a tick: the originals are kept safe
            svg(viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
              path(d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z")
              path(d="M9 12l2 2 4-4")
        //- the note field unfolds downward inside the panel (grid row 0fr to 1fr)
        .note(:class="{ on: noteOpen }" :inert="!noteOpen")
          .note-in
            textarea(
              v-model="note"
              maxlength="1000"
              :readonly="readonly"
              :disabled="!clip"
              aria-label="影片備註"
              placeholder="備註（可在搜尋頁用文字查詢）"
              @change="saveNote"
            )
      //- outside .inner (which is clipped while it unrolls): it hangs over the panel's top-right corner
      button.x(type="button" aria-label="收合" title="收合" @click="close")
        svg(viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true")
          path(d="M6 6l12 12M18 6L6 18")
</template>

<style scoped>
.tools {
  --tw: min(280px, calc(100vw - 80px)); /* width of the note field */
  --h: 36px; /* the closed button and the opened row are the same height */
  --ease: cubic-bezier(0.3, 0.8, 0.3, 1);
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 2;
  max-width: calc(100% - 16px);
  display: grid;
  align-items: end;
  justify-items: start;
  pointer-events: none; /* only what is showing takes clicks; the rest of the corner still plays/pauses the video */
}
.fab,
.panel {
  grid-area: 1 / 1;
}
.fab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--h);
  height: var(--h);
  padding: 0;
  border: none;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.5);
  color: rgb(255 255 255 / 0.85);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  backdrop-filter: blur(2px);
  pointer-events: auto;
  transition:
    opacity 0.12s linear 0.1s,
    transform 0.2s var(--ease),
    background 0.15s;
}
.fab:hover {
  background: rgb(0 0 0 / 0.7);
}
.tools.open .fab {
  opacity: 0;
  transform: scale(0.85);
  pointer-events: none;
  transition-delay: 0s;
}
.star {
  position: relative;
  display: grid;
  place-items: center;
  font-size: 1.4rem; /* the star is 1em wide: same size and colours as the stars of the opened panel */
  color: rgb(255 255 255 / 0.45);
}
.star > * {
  grid-area: 1 / 1;
}
.star.on {
  color: var(--star);
}
/* the rating, in the middle of the star */
.num {
  margin-top: 1px;
  font-size: 0.5em;
  line-height: 1;
  font-weight: 800;
  color: #2b2100;
}
/* the originals are marked for backup: a small accent dot on the corner */
.dot {
  position: absolute;
  right: 1px;
  top: 1px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--accent);
  border: 1.5px solid #000;
}
.panel {
  position: relative;
  max-width: 100%;
  pointer-events: none;
}
.tools.open .panel {
  pointer-events: auto;
}
.inner {
  min-height: var(--h);
  padding: 0 8px;
  border-radius: calc(var(--h) / 2);
  background: rgb(0 0 0 / 0.65);
  backdrop-filter: blur(3px);
  color: #fff;
  /* closed: clipped down to the round button's width at the left edge; opened: unrolled to the right */
  clip-path: inset(0 calc(100% - var(--h)) 0 0 round calc(var(--h) / 2));
  opacity: 0;
  transition:
    clip-path 0.28s var(--ease),
    opacity 0.15s linear;
}
.tools.open .inner {
  clip-path: inset(0 0 0 0 round calc(var(--h) / 2));
  opacity: 1;
}
.row {
  display: flex;
  align-items: center;
  gap: 4px;
  height: var(--h);
}
.rate {
  margin-right: 4px;
}
.rate > :deep(*) {
  color: rgb(255 255 255 / 0.45);
}
.rate > :deep(.on) {
  color: var(--star);
}
.rate > :deep(button) {
  font-size: 1.4rem;
}
.ic {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: rgb(255 255 255 / 0.85);
  cursor: pointer;
}
.ic:hover:not(:disabled) {
  background: rgb(255 255 255 / 0.15);
}
.ic.on {
  background: var(--accent);
  color: var(--accent-text);
}
.ic.hint:not(.on) {
  border-color: var(--suspect);
  color: var(--suspect);
}
.ic:disabled {
  cursor: default;
}
.x {
  position: absolute;
  right: -7px;
  top: -7px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgb(255 255 255 / 0.35);
  border-radius: 50%;
  background: #2a302d;
  color: #fff;
  cursor: pointer;
  opacity: 0;
  transform: scale(0.5);
  transition:
    opacity 0.15s linear,
    transform 0.2s var(--ease);
}
.tools.open .x {
  opacity: 1;
  transform: none;
  transition-delay: 0.12s;
}
.x:hover {
  background: #3a423e;
}
.note {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.25s var(--ease);
}
.note.on {
  grid-template-rows: 1fr;
}
.note-in {
  min-height: 0;
  overflow: hidden;
  /* closed: no width of its own, so the panel is only as wide as the button row; opened: widens to the field */
  width: 0;
  transition: width 0.25s var(--ease);
}
.note.on .note-in {
  width: var(--tw);
}
textarea {
  display: block;
  box-sizing: border-box;
  width: var(--tw);
  height: 72px; /* fixed: the corner stays the size it is whatever is typed */
  margin: 0 0 8px;
  resize: none;
  background: rgb(0 0 0 / 0.45);
  color: #fff;
  border: 1px solid rgb(255 255 255 / 0.25);
  border-radius: 8px;
  padding: 6px 8px;
  font: inherit;
  font-size: 0.85rem;
}
textarea::placeholder {
  color: rgb(255 255 255 / 0.55);
}
@media (prefers-reduced-motion: reduce) {
  .fab,
  .inner,
  .x,
  .note,
  .note-in {
    transition: none;
  }
}
</style>
