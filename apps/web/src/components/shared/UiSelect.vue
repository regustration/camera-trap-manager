<script setup lang="ts">
// 取代原生 <select> 的下拉（Naive UI NSelect）。模型是字串；選項為 { value, label, disabled? }。
// 與原生一樣不可清除、不可輸入搜尋；label 外面的 <label> 仍可帶 aria-label 給讀屏。
import { NSelect, type SelectOption } from "naive-ui";
import { computed } from "vue";

export interface UiOption {
  value: string;
  label: string;
  disabled?: boolean;
}
const props = defineProps<{ options: UiOption[]; label?: string; placeholder?: string; disabled?: boolean; invalid?: boolean }>();
const value = defineModel<string>({ required: true });
const shown = computed(() => (props.options.some((o) => o.value === value.value) ? value.value : null));
</script>

<template>
  <NSelect
    class="ui-select"
    :value="shown"
    :options="(options as SelectOption[])"
    :aria-label="label"
    :placeholder="placeholder ?? '請選擇'"
    :disabled="disabled"
    :status="invalid ? 'error' : undefined"
    :consistent-menu-width="false"
    @update:value="(v: string | null) => v !== null && (value = v)"
  />
</template>

<style>
.ui-select { min-width: 160px; width: 100%; }
</style>
