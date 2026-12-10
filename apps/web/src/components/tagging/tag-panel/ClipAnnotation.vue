<script setup lang="ts">
// Stars and a note for the clip being watched (an event with several clips: each has its own).
import { ref, watch } from "vue";
import type { EventRow } from "@/api";
import StarRating from "@/components/shared/StarRating.vue";
import { clipLabel } from "@/lib/tagging/player";

const props = defineProps<{
  clip: EventRow["media"][number] | null;
  /** Position of the clip within the event, and how many there are. */
  index: number;
  count: number;
  readonly?: boolean;
}>();
const emit = defineEmits<{ rate: [stars: number | null]; note: [text: string | null] }>();

const note = ref("");
watch(() => props.clip?.id, () => (note.value = props.clip?.note ?? ""), { immediate: true });

function saveNote() {
  const text = note.value.trim();
  note.value = text;
  if (text === (props.clip?.note ?? "")) return;
  emit("note", text || null);
}
</script>

<template lang="pug">
  section.card.annotate(aria-label="影片星等與備註")
    h3
      | 這支影片
      span.muted.small(v-if="count > 1") （{{ clipLabel(index, count) }}）
    .stars-row
      StarRating(
        :model-value="clip?.rating ?? null"
        :readonly="readonly"
        :disabled="!clip"
        @update:model-value="emit('rate', $event)"
      )
      span.muted.small
        | {{ clip?.rating ? `${clip.rating} 星` : "未評星" }}
        template(v-if="!readonly") · Shift+1～5
    label.note(v-if="!readonly")
      span.sr 影片備註
      input(
        v-model="note"
        type="text"
        maxlength="1000"
        :disabled="!clip"
        placeholder="備註（可在搜尋頁用文字查詢）"
        @change="saveNote"
      )
    p.small(v-else-if="clip?.note") {{ clip.note }}
</template>

<style scoped>
h3 {
  margin: 0 0 8px;
  font-size: 0.95rem;
}
.card {
  border-top: 1px solid var(--line);
  padding: 10px 0 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.85rem;
  min-width: 0;
}
label input {
  width: 100%;
}
.stars-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.small {
  font-size: 0.8rem;
}
</style>
