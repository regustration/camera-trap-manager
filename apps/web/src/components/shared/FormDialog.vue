<script setup lang="ts">
// A modal dialog for an add / edit form. The parent mounts it with v-if and closes it by dropping the v-if on `close`.
// Esc and the × button ask to close; a click on the backdrop does not, so a half-filled form is never lost by accident.
import { lockPageScroll } from "@/lib/scroll-lock";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();

const dlg = ref<HTMLDialogElement | null>(null);
let unlock: (() => void) | null = null;
const opener = document.activeElement as HTMLElement | null; // gets the focus back when the dialog closes

onMounted(async () => {
  dlg.value?.showModal();
  unlock = lockPageScroll();
  await nextTick();
  // the first field, unless the parent has already put the cursor somewhere in the form
  const body = dlg.value?.querySelector<HTMLElement>(".body");
  if (body && !body.contains(document.activeElement)) body.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled])")?.focus();
});
onBeforeUnmount(() => {
  unlock?.();
  dlg.value?.close();
  if (opener?.isConnected) opener.focus();
});
</script>

<template lang="pug">
dialog(ref="dlg" aria-labelledby="form-dialog-title" @cancel.prevent="emit('close')")
  header
    h3#form-dialog-title {{ title }}
    button.x(type="button" aria-label="關閉" title="關閉" @click="emit('close')") ×
  .body
    slot
</template>

<style scoped lang="scss">
dialog {
  width: min(860px, 94vw);
  max-height: 90dvh;
  padding: 0;
  display: none;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  overflow: hidden;

  &[open] {
    display: flex;
  }
  &::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 20px 10px;
    border-bottom: 1px solid var(--line);
  }
  h3 {
    margin: 0;
    font-size: 1.05rem;
  }
  .x {
    border: none;
    background: none;
    font-size: 1.4rem;
    line-height: 1;
    padding: 2px 8px;
    color: var(--muted);

    &:hover {
      color: var(--text);
    }
  }
  .body {
    padding: 16px 20px 20px;
    overflow-y: auto;
  }
}
</style>
