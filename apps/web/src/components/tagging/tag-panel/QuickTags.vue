<script setup lang="ts">
// One-click tags for the non-animal types, and undo of the last one. Species are picked in the form instead.
import type { ObservationType } from "@/api";
import { OBS_TYPE_LABEL } from "@/lib/format";
import { QUICK_TYPES, quickBlocked } from "@/lib/tagging/tagging";

defineProps<{ busy: boolean; tagged: boolean }>();
const emit = defineEmits<{ tag: [type: ObservationType]; undo: [] }>();

const QUICK_TYPE_LABEL: Partial<Record<ObservationType, string>> = { blank: "空拍" }; // short: the button is narrow
</script>

<template lang="pug">
  section.card.quick(aria-label="快速標記")
    h3(title="按一下，或按鍵盤上的鍵。物種請用上方表單選。") 快速標記
    .quick-tags__grid.types
      button(
        v-for="t in QUICK_TYPES"
        :key="t.type"
        type="button"
        :disabled="busy || quickBlocked(t.type, tagged)"
        :title="t.type === 'blank' && tagged ? '這個事件已有標記' : ''"
        @click="emit('tag', t.type)"
      )
        kbd {{ t.key }}
        span.lbl {{ QUICK_TYPE_LABEL[t.type] ?? OBS_TYPE_LABEL[t.type] }}
      button(type="button" :disabled="busy" title="復原剛剛的快速標記" @click="emit('undo')")
        kbd Z
        span.lbl 復原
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
.quick-tags__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
  gap: 6px;
  margin-bottom: 6px;
}
.quick-tags__grid.types {
  grid-template-columns: repeat(auto-fill, minmax(5.2rem, 1fr)); /* wraps instead of squeezing labels like 無法辨識 */
}
.quick-tags__grid button {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding-left: 6px;
  padding-right: 6px;
}
.quick-tags__grid .lbl {
  font-size: 0.85rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
