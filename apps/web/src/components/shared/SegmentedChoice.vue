<script setup lang="ts">
// A few mutually exclusive options as equal-width segments: a 32px frame with 3px inside, the chosen
// segment 24px high on a solid green fill. A radio group underneath, so the arrow keys keep working.
import { NRadioButton, NRadioGroup } from "naive-ui";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}
defineProps<{ options: readonly SegmentOption<string>[]; label: string; name?: string; disabled?: boolean }>();
const value = defineModel<string>({ required: true });
</script>

<template>
  <NRadioGroup v-model:value="value" class="segmented" :name="name ?? label" :aria-label="label" :disabled="disabled">
    <NRadioButton v-for="o in options" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</NRadioButton>
  </NRadioGroup>
</template>

<style scoped>
.segmented.n-radio-group.n-radio-group--button-group {
  display: flex; width: 100%; height: var(--ui-control-h); padding: 3px; gap: 3px;
  background: var(--bg); border: 1px solid var(--ui-border); border-radius: 9px;
}
.segmented :deep(.n-radio-group__splitor) { display: none; }
.segmented :deep(.n-radio-button) { flex: 1; text-align: center; padding-inline: 4px; border-radius: 6px; }
.segmented :deep(.n-radio-button .n-radio-button__state-border) { border-radius: inherit; }
.segmented :deep(.n-radio-button--checked) { font-weight: 600; }
</style>
