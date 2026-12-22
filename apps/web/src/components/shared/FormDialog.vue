<script setup lang="ts">
// 新增／編輯表單的對話框（Naive UI NModal）。父層用 v-if 掛載，收到 `close` 就把 v-if 關掉。
// Esc 與右上角 × 只是「要求關閉」；點遮罩不關，所以填到一半的表單不會被誤點丟掉。
// 焦點陷阱、捲動鎖定、疊層順序都交給 NModal；這裡只做兩件事：開啟後把游標放到第一個欄位（除非父層已放好），
// 關閉後把焦點還給打開它的按鈕。
import { NModal } from "naive-ui";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useLayeredEsc } from "@/lib/layeredEsc";

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();

const body = ref<HTMLElement | null>(null);
useLayeredEsc(() => emit("close"));
const opener = document.activeElement as HTMLElement | null;

// 內容在 NModal 的轉場開始後才掛上，所以最多重試 1 秒；父層已把游標放進表單就不動它。
async function focusFirst() {
  for (let i = 0; i < 20; i++) {
    await nextTick();
    const el = body.value;
    if (el?.contains(document.activeElement)) return;
    const first = el?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled]), .n-select:not(.n-select--disabled) [tabindex]");
    if (first) {
      first.focus();
      if (el!.contains(document.activeElement)) return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
onMounted(focusFirst);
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
    :style="{ width: 'min(860px, 94vw)', maxHeight: '90dvh' }"
    content-style="overflow-y: auto; max-height: calc(90dvh - 90px)"
    aria-modal="true"
    @close="emit('close')"
  >
    <div ref="body"><slot /></div>
  </NModal>
</template>
