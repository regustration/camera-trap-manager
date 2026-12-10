<script setup lang="ts">
// Key video: a person decides whether the originals get a second copy; a rare species only suggests it.
import { computed } from "vue";
import type { EventRow, Species } from "@/api";
import { rareSpeciesOn } from "@/lib/tagging/tagging";

const props = defineProps<{ event: EventRow; species: Species[]; busy: boolean; readonly?: boolean }>();
const emit = defineEmits<{ toggle: [] }>();

const rareHere = computed(() => rareSpeciesOn(props.event, props.species));
const backedUpCount = computed(() => props.event.media.filter((m) => m.backedUp).length);
const suggestBackup = computed(() => rareHere.value.length > 0 && !props.event.keepBackup);
</script>

<template lang="pug">
  section.keep(:class="{ on: event.keepBackup, hint: suggestBackup }" aria-label="影片備份")
    .keep-row
      button(
        v-if="!readonly"
        type="button"
        :class="{ primary: suggestBackup }"
        :aria-pressed="event.keepBackup"
        :disabled="busy"
        title="標記後，用 backup-videos 指令把原始檔複製到備份資料夾（K）"
        @click="emit('toggle')"
      )
        kbd K
        |  {{ event.keepBackup ? "已標為需備份" : "標為需備份" }}
      span.muted.small(v-else-if="event.keepBackup") 已標為需備份
      span.hint-text(v-if="suggestBackup" role="status") 有稀有物種（{{ rareHere.join("、") }}），建議備份
      span.muted.small(v-else-if="event.keepBackup") {{ backedUpCount === event.media.length ? "原始檔已全部備份" : `已備份 ${backedUpCount} / ${event.media.length}（執行 backup-videos 後複製）` }}
</template>

<style scoped>
.keep {
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.keep.hint .hint-text {
  font-weight: 600;
  color: var(--suspect);
}
.keep-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
}
.keep.on .keep-row button {
  border-color: var(--accent);
}
.small {
  font-size: 0.8rem;
}
</style>
