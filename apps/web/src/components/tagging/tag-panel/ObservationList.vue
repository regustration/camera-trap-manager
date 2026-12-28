<script setup lang="ts">
// "Already tagged": the observations of the event, with edit and delete (delete asks once).
import { ref, watch } from "vue";
import type { EventRow, Observation } from "@/api";
import { describeObservation } from "@/lib/format";

const props = defineProps<{
  event: EventRow;
  /** The observation the form is editing, highlighted. */
  editingId: string | null;
  busy: boolean;
  readonly?: boolean;
  /** Why it is read-only: the event's batch is archived (not the person's role). */
  locked?: boolean;
}>();
const emit = defineEmits<{ edit: [o: Observation]; remove: [o: Observation] }>();

const confirmDelete = ref<string | null>(null);
watch(
  () => props.event.id,
  () => (confirmDelete.value = null),
);
function remove(o: Observation) {
  confirmDelete.value = null;
  emit("remove", o);
}
</script>

<template lang="pug">
  section.border-t.border-line.mt-4(class="pt-3.5 pb-2.5" aria-label="已有的標記")
    h3.m-0(class="mb-2.5 text-[1rem]")
      | 已標記
      span.muted(class="ml-[12px] text-[0.9rem]") {{ event.observations.length }} 筆
    ul.m-0.p-0.list-none.border.border-line.rounded-lg(v-if="event.observations.length")
      li.flex.justify-between.gap-3.px-3.py-2.border-b.border-line(class="last:border-b-0" v-for="o in event.observations" :key="o.id" :class="{ 'bg-corrected-bg': o.id === editingId }")
        div
          strong {{ describeObservation(o) }}
          span.muted(v-if="o.scientificName")
            | ·
            i {{ o.scientificName }}
          .muted(class="text-[0.9rem]" v-if="o.behavior || o.comments") {{ [o.behavior, o.comments].filter(Boolean).join(" · ") }}
          .muted(class="text-[0.9rem]" v-if="o.taggedBy") 標記者：{{ o.taggedBy }}
        .whitespace-nowrap(v-if="!readonly")
          template(v-if="confirmDelete === o.id")
            button.danger(:disabled="busy" @click="remove(o)") 確定刪除
            button.link(@click="confirmDelete = null") 取消
          template(v-else)
            button.link(:disabled="busy" @click="emit('edit', o)") 編輯
            button.link(:disabled="busy" @click="confirmDelete = o.id") 刪除
    p.muted(class="text-[0.9rem]" v-else) 還沒有標記。
    p.muted(class="text-[0.9rem]" v-if="readonly") {{ locked ? "這個批次已歸檔，只能查看；要修改請先解鎖。" : "你是檢視者，只能查看，不能標記。" }}
</template>
