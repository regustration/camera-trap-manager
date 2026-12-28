<script setup lang="ts">
// The slim bar of the tagging workspace. The site navigation is hidden while tagging, so everything that leaves or
// changes the work is here: back to where the person came from, another batch, the event list, the whole window.
import { NButton } from "naive-ui";
import Glyph from "@/components/shared/Glyph.vue";

defineProps<{
  /** The deployment's place name (the camera's name when it has none). */
  place: string;
  batch: string;
  total: number;
  pending: number;
  listOpen: boolean;
  fullscreen: boolean;
  /** Offer "標記完成" once every event has a tag (not for locked batches or viewers). */
  canComplete: boolean;
  locked: boolean;
}>();
const emit = defineEmits<{ exit: []; "switch-batch": []; "toggle-list": []; "toggle-fullscreen": []; complete: [] }>();
</script>

<template>
  <header class="tbar" aria-label="標記工作區">
    <NButton size="small" quaternary aria-label="退出標記，回到原來的頁面" @click="emit('exit')">
      <Glyph name="back" :size="16" /> 退出
    </NButton>
    <div class="tbar__where">
      <strong>{{ place }}</strong>
      <span class="muted">批次 {{ batch }}</span>
      <span v-if="locked" class="tbar__lock">已歸檔 · 只能檢視</span>
    </div>
    <span class="tbar__progress" role="status">
      <template v-if="total">已標 {{ total - pending }} / {{ total }}<template v-if="!pending"> · 全部標完</template></template>
      <template v-else>這一批沒有事件</template>
    </span>
    <span class="tbar__space" />
    <NButton v-if="canComplete && !pending && total" size="small" type="primary" @click="emit('complete')">標記完成</NButton>
    <NButton size="small" @click="emit('switch-batch')">換批</NButton>
    <NButton size="small" :aria-pressed="listOpen" @click="emit('toggle-list')">{{ listOpen ? "收起事件清單" : "事件清單" }}</NButton>
    <NButton size="small" :aria-pressed="fullscreen" @click="emit('toggle-fullscreen')">{{ fullscreen ? "離開全螢幕" : "全螢幕" }}</NButton>
  </header>
</template>

<style scoped>
.tbar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 0 -24px 10px;
  padding: 8px 24px;
  background: var(--ui-paper);
  border-bottom: 1px solid var(--ui-border);
}
.tbar__where {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  min-width: 0;
}
.tbar__lock {
  font-size: 0.9rem;
  color: var(--suspect);
}
.tbar__progress {
  font-size: 1rem;
  color: var(--ui-muted);
}
.tbar__space {
  flex: 1;
}
@media (max-width: 640px) {
  .tbar {
    margin: 0 -12px 8px;
    padding: 6px 12px;
  }
}
</style>
