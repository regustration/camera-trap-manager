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
  section.done(aria-label="已有的標記")
    h3
      | 已標記
      span.muted.small {{ event.observations.length }} 筆
    ul.list(v-if="event.observations.length")
      li(v-for="o in event.observations" :key="o.id" :class="{ editing: o.id === editingId }")
        div
          strong {{ describeObservation(o) }}
          span.muted(v-if="o.scientificName")
            | ·
            i {{ o.scientificName }}
          .muted.small(v-if="o.behavior || o.comments") {{ [o.behavior, o.comments].filter(Boolean).join(" · ") }}
          .muted.small(v-if="o.taggedBy") 標記者：{{ o.taggedBy }}
        .end(v-if="!readonly")
          template(v-if="confirmDelete === o.id")
            button.danger(:disabled="busy" @click="remove(o)") 確定刪除
            button.link(@click="confirmDelete = null") 取消
          template(v-else)
            button.link(:disabled="busy" @click="emit('edit', o)") 編輯
            button.link(:disabled="busy" @click="confirmDelete = o.id") 刪除
    p.muted.small(v-else) 還沒有標記。
    p.muted.small(v-if="readonly") {{ locked ? "這個批次已歸檔，只能查看；要修改請先解鎖。" : "你是檢視者，只能查看，不能標記。" }}
</template>

<style scoped>
h3 {
  margin: 0 0 10px;
  font-size: 0.95rem;
}
.done {
  border-top: 1px solid var(--line);
  margin-top: 16px; /* breathing room under the player / thumbnail strip */
  padding: 14px 0 10px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line);
}
.list li:last-child {
  border-bottom: none;
}
.list li.editing {
  background: var(--corrected-bg);
}
.small {
  font-size: 0.8rem;
}
.end {
  white-space: nowrap;
}
</style>
