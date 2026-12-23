<script setup lang="ts" generic="K extends string">
// 設定對話框的外殼（專案設定、系統設定共用）：左側分頁、右側內容；窄螢幕分頁改排在上方。
// 點遮罩不關，填到一半的表單不會被誤點丟掉。內層再開對話框（新增物種、確認刪除…）時，Esc 只關內層。
import { NModal } from "naive-ui";
import { onBeforeUnmount } from "vue";
import { useLayeredEsc } from "@/lib/layeredEsc";

defineProps<{ title: string; tabs: Array<{ key: K; label: string }> }>();
const tab = defineModel<K>("tab", { required: true });
const emit = defineEmits<{ close: [] }>();

useLayeredEsc(
  () => emit("close"),
  () => document.querySelectorAll(".n-modal").length > 1,
);
const opener = document.activeElement as HTMLElement | null;
onBeforeUnmount(() => {
  if (opener?.isConnected) opener.focus();
});
</script>

<template>
  <NModal
    :show="true"
    preset="card"
    :title="title"
    :mask-closable="false"
    :close-on-esc="false"
    :trap-focus="true"
    :auto-focus="false"
    :segmented="{ content: true }"
    :style="{ width: 'min(1080px, 96vw)', height: '88dvh' }"
    content-style="display: flex; min-height: 0; padding: 0"
    aria-modal="true"
    @close="emit('close')"
  >
    <div class="settings">
      <nav class="settings__tabs" role="tablist" :aria-label="title">
        <button
          v-for="t in tabs"
          :key="t.key"
          type="button"
          role="tab"
          :aria-selected="tab === t.key"
          :class="{ on: tab === t.key }"
          @click="tab = t.key"
        >
          {{ t.label }}
        </button>
      </nav>
      <div :key="tab" class="settings__body" role="tabpanel"><slot /></div>
    </div>
  </NModal>
</template>

<style scoped>
.settings {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.settings__tabs {
  flex: none;
  width: 160px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 10px;
  border-right: 1px solid var(--line);
  overflow: auto;
}
.settings__tabs button {
  flex: none;
  border: none;
  background: none;
  padding: 7px 10px;
  text-align: left;
  border-radius: 8px;
  white-space: nowrap;
}
.settings__tabs button.on {
  background: var(--ok-bg);
  color: var(--accent);
  font-weight: 600;
}
.settings__body {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 12px 20px 20px;
}
@media (max-width: 700px) {
  .settings {
    flex-direction: column;
  }
  .settings__tabs {
    width: auto;
    flex-direction: row;
    border-right: none;
    border-bottom: 1px solid var(--line);
    padding: 8px 10px;
  }
  .settings__body {
    padding: 10px 12px 16px;
  }
}
</style>
