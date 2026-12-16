<script setup lang="ts">
// The app's own confirmation dialog (instead of window.confirm). Driven by askConfirm() in lib/confirm.ts.
import { nextTick, ref, watch } from "vue";
import { answerConfirm, confirmState } from "@/lib/confirm";

const dlg = ref<HTMLDialogElement | null>(null);
const cancelBtn = ref<HTMLButtonElement | null>(null);

watch(
  () => confirmState.open,
  async (open) => {
    const d = dlg.value;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      await nextTick();
      cancelBtn.value?.focus(); // the safe choice has focus, so Enter never confirms by accident
    } else if (!open && d.open) d.close();
  },
);

/** Escape or backdrop: same as cancel. */
function onClose() {
  if (confirmState.open) answerConfirm(false);
}
</script>

<template lang="pug">
  dialog(ref="dlg" role="alertdialog" aria-labelledby="confirm-title" @close="onClose" @click.self="answerConfirm(false)")
    template(v-if="confirmState.options")
      h3#confirm-title {{ confirmState.options.title }}
      p(v-for="(line, i) in confirmState.options.message ?? []" :key="i") {{ line }}
      .acts
        button(ref="cancelBtn" type="button" @click="answerConfirm(false)") {{ confirmState.options.cancelLabel ?? "取消" }}
        button(type="button" :class="confirmState.options.danger ? 'danger' : 'primary'" @click="answerConfirm(true)") {{ confirmState.options.confirmLabel ?? "確定" }}
</template>

<style scoped>
dialog {
  width: min(440px, 92vw);
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  padding: 18px 20px;
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.5);
}
h3 {
  margin: 0 0 10px;
  font-size: 1.05rem;
}
p {
  margin: 0 0 8px;
  font-size: 0.9rem;
  line-height: 1.5;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}
</style>
