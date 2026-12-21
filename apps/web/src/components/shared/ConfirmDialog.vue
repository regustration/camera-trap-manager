<script setup lang="ts">
// The app's confirmation dialog (instead of window.confirm), a Naive UI modal. Driven by askConfirm() in
// lib/confirm.ts: that module keeps the Promise, this component only shows the pending question.
import { nextTick, ref, watch } from "vue";
import { NButton, NModal } from "naive-ui";
import { answerConfirm, confirmState } from "@/lib/confirm";

const cancelBtn = ref<InstanceType<typeof NButton> | null>(null);

// The safe choice has focus, so Enter never confirms by accident. A question that replaces another one keeps
// the modal open, so focus is set on every new question, not only when the modal opens.
watch(
  () => confirmState.options,
  async (options) => {
    if (!options) return;
    await nextTick();
    cancelBtn.value?.$el?.focus();
  },
  { flush: "post", immediate: true },
);
const onShow = (show: boolean) => {
  if (!show) answerConfirm(false); // Esc, the backdrop and the close button all mean "cancel"
};
</script>

<template>
  <NModal :show="confirmState.open" role="alertdialog" preset="card" :style="{ width: 'min(440px, 92vw)' }"
    :title="confirmState.options?.title" :auto-focus="false" :trap-focus="true" :close-on-esc="true"
    :mask-closable="true" :closable="false" aria-labelledby="confirm-title" @update:show="onShow">
    <template #header><span id="confirm-title">{{ confirmState.options?.title }}</span></template>
    <p v-for="(line, i) in confirmState.options?.message ?? []" :key="i" class="line">{{ line }}</p>
    <template #footer>
      <div class="acts">
        <NButton ref="cancelBtn" @click="answerConfirm(false)">{{ confirmState.options?.cancelLabel ?? "取消" }}</NButton>
        <NButton :type="confirmState.options?.danger ? 'error' : 'primary'" @click="answerConfirm(true)">
          {{ confirmState.options?.confirmLabel ?? "確定" }}
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.line {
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
}
</style>
