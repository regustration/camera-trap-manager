<script setup lang="ts">
// 加入影像: the rated files that are not in the report yet, as a dialog with the same cards as the featured list.
// It stays open while several are added; the parent reloads the list after each one.
import { computed, onBeforeUnmount, onMounted, ref, defineAsyncComponent } from "vue";
import SpeciesChips from "./SpeciesChips.vue";
import { api, type ReportCandidate, type ReportCandidateFilter } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import { formatBytes } from "@/lib/format";
import { lockPageScroll } from "@/lib/scroll-lock";
import { day } from "./reportDisplay";
const UiSelect = defineAsyncComponent(() => import("@/components/shared/UiSelect.vue"));

const speciesOptions = computed(() => [{ value: "", label: "全部物種" }, ...props.filters.map((f) => ({ value: f.key, label: `${f.name}（${f.count}）` }))]);
const props = defineProps<{
  candidates: ReportCandidate[];
  /** Every species (and 其他) that has rated files, with the counts: the filter does not depend on which are shown. */
  filters: ReportCandidateFilter[];
  /** The one the list is narrowed to ("" = all). */
  species: string;
  loading: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ close: []; add: [c: ReportCandidate]; remove: [mediaId: string]; play: [c: ReportCandidate]; pickSpecies: [key: string] }>();

const dlg = ref<HTMLDialogElement | null>(null);
// The page behind does not scroll while the dialog is open.
let release: (() => void) | null = null;
onMounted(() => {
  dlg.value?.showModal();
  release = lockPageScroll();
});
onBeforeUnmount(() => release?.());

const groups = computed(() => {
  const m = new Map<string, { name: string; items: ReportCandidate[] }>();
  for (const c of props.candidates) {
    const g = m.get(c.speciesName) ?? { name: c.speciesName, items: [] };
    g.items.push(c);
    m.set(c.speciesName, g);
  }
  return [...m.values()];
});
/** A click outside the dialog's box (on the backdrop) closes it; one on its padding does not. */
function onBackdrop(e: MouseEvent) {
  const r = dlg.value?.getBoundingClientRect();
  if (e.target === dlg.value && r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) emit("close");
}
</script>

<template lang="pug">
  dialog.cand-dialog(ref="dlg" aria-labelledby="cand-title" @cancel.prevent="emit('close')" @click="onBackdrop")
    header
      h2#cand-title 加入影像
      button(type="button" @click="emit('close')") 完成
    p.muted.small 全部已評星的檔案，評分高的在前面（最多 200 筆）。已在報告內的卡片有強調色外框，按鈕是「移出報告」。不是動物的影片列在「其他」。變更會立即儲存。
    label.sp-filter(v-if="filters.length > 1 || species")
      | 篩選物種
      UiSelect(:model-value="species" label="篩選物種" :options="speciesOptions" :disabled="busy" @update:model-value="emit('pickSpecies', $event)")
    .body
      p.muted(v-if="loading" role="status") 載入候選影像中…
      p.muted(v-else-if="!groups.length") 沒有已評星的檔案。請到「標記事件」評星。
      .group(v-for="g in groups" :key="g.name")
        h4 {{ g.name }}（{{ g.items.length }}）
        .cards
          figure.item(v-for="c in g.items" :key="c.mediaId + (c.speciesId ?? '')" :class="{ in: c.featured }")
            component.open(
              :is="c.type === 'VIDEO' ? 'button' : 'a'"
              v-bind="c.type === 'VIDEO' ? { type: 'button', onClick: () => emit('play', c) } : { href: api.streamUrl(c.mediaId), target: '_blank', rel: 'noopener noreferrer' }"
              :title="c.type === 'VIDEO' ? '播放影片' : '開啟原始照片'"
            )
              img(v-if="c.hasThumb" :src="api.thumbUrl(c.mediaId)" :alt="c.filename" loading="lazy")
              .nothumb(v-else) {{ c.type === "VIDEO" ? "影片" : "照片" }}
              span.play(v-if="c.type === 'VIDEO'" aria-hidden="true") ▶
            figcaption
              span.fn(:title="c.filename") {{ c.filename }}
              span.muted.small {{ day(c.takenAt) }}
              StarRating(:model-value="c.rating" readonly)
              span.muted.small {{ c.type === "VIDEO" ? "影片" : "照片" }} · {{ formatBytes(c.sizeBytes) }}
              button.link.act.danger(v-if="c.featured" type="button" :disabled="busy" @click="emit('remove', c.mediaId)") 移出報告
              button.link.act(v-else type="button" :disabled="busy" @click="emit('add', c)") 加入
              SpeciesChips(v-if="c.contents.length" :contents="c.contents")
              p.note(v-if="c.note" :title="c.note") 備註：{{ c.note }}
</template>

<style scoped>
.cand-dialog {
  width: min(980px, 94vw);
  height: min(88vh, 900px); /* fixed: the size does not follow how many files there are */
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  padding: 18px 20px;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.cand-dialog[open] {
  display: flex;
  flex-direction: column;
}
.cand-dialog > * {
  flex: none;
}
/* only the cards scroll; the title, the note and the filter stay put */
.cand-dialog > .body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin-right: -8px;
  padding-right: 8px;
}
.cand-dialog::backdrop {
  background: rgb(0 0 0 / 0.5);
}
.cand-dialog > * + * {
  margin-top: 12px;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
h2 {
  margin: 0;
  font-size: 1.05rem;
}
.sp-filter {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 1rem;
  max-width: 260px;
}
h4 {
  margin-bottom: 12px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  gap: 10px;
}
.item {
  margin: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface);
}
.open {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  border-radius: 0;
  cursor: pointer;
}
.play {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgb(0 0 0 / 0.55);
  color: #fff;
  font-size: 1rem;
  pointer-events: none;
  transition: background 0.15s;
}
.open:hover .play {
  background: var(--accent);
}
.item img,
.nothumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
  background: #0001;
}
.nothumb {
  display: grid;
  place-items: center;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  padding: 6px 8px;
}
.item.in {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent); /* 3px in all, drawn outside so the card does not change size */
}
/* 加入 and 移出報告 sit at the right end of the size line on every card */
.act {
  margin-left: auto;
}
/* the same red as 移出報告 on the cards of the featured list (that rule is scoped to the report page) */
.link.danger {
  color: var(--danger);
}
.note { flex: 1 0 100%; margin: 0; font-size: 0.93rem; color: var(--muted); white-space: pre-line; }
.fn {
  flex: 1 0 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.93rem;
}
</style>
