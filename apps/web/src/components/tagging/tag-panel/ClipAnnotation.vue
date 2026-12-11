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
  section.border-t.border-line(class="pt-2.5 pb-3" aria-label="影片星等與備註")
    h3.m-0.mb-2(class="text-[0.95rem]")
      | 這支影片
      span.muted(class="text-[0.8rem]" v-if="count > 1") （{{ clipLabel(index, count) }}）
    .flex.items-center(class="gap-2.5 mb-1.5")
      StarRating(
        :model-value="clip?.rating ?? null"
        :readonly="readonly"
        :disabled="!clip"
        @update:model-value="emit('rate', $event)"
      )
      span.muted(class="text-[0.8rem]")
        | {{ clip?.rating ? `${clip.rating} 星` : "未評星" }}
        template(v-if="!readonly") · Shift+1～5
    label.flex.flex-col.min-w-0(class="gap-[3px] text-[0.85rem]" v-if="!readonly")
      span.sr-only 影片備註
      input.w-full(
        v-model="note"
        type="text"
        maxlength="1000"
        :disabled="!clip"
        placeholder="備註（可在搜尋頁用文字查詢）"
        @change="saveNote"
      )
    p(class="text-[0.8rem]" v-else-if="clip?.note") {{ clip.note }}
</template>
